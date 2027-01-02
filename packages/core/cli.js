#!/usr/bin/env node

/**
 * n-dx CLI orchestrator — top-level entry point for all commands.
 *
 * ## Architectural layering
 *
 * The monorepo follows a strict four-tier dependency hierarchy:
 *
 * ```
 *   Orchestration  cli.js, web.js, ci.js
 *        ↓
 *   Execution      hench (autonomous agent)
 *        ↓
 *   Domain         rex (PRD management) · sourcevision (static analysis)
 *        ↓
 *   Foundation     @n-dx/llm-client (shared types, API abstraction)
 * ```
 *
 * Each layer only imports from the layer directly below it:
 * - **Orchestration** spawns tool CLIs as child processes (no library imports).
 * - **Execution** (hench) imports rex for task management via a single
 *   gateway module (`hench/src/prd/ops.ts`), keeping the cross-package
 *   surface explicit.
 * - **Domain** packages (rex, sourcevision) are fully independent —
 *   they never import each other and share data only through the
 *   orchestration or web layer.
 * - **Foundation** (`@n-dx/llm-client`) provides the shared type
 *   contracts and API client that prevent circular dependencies.
 *
 * This layering ensures the import graph remains a DAG with zero
 * circular dependencies, enabling independent builds and testing.
 *
 * @module n-dx/cli
 */

import { spawn, execFileSync } from "child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync } from "fs";
import { createRequire } from "module";
import { disableCwdCommandSearch, execFileSyncCli } from "./win-spawn.js";
import { ensureSourceBuild } from "./source-build.js";
import { basename, dirname, isAbsolute, join, resolve } from "path";
import { fileURLToPath } from "url";
import { createInterface } from "readline/promises";
import { runConfig, runAuthCheck, loadProjectConfig, ignoredRootConfigWarning, repairProjectConfig, experimentalEnv, isConfigKey, readReviewerSettings, loadExtensionConfig, beginOwnConfigWrite, waitForConfigRun } from "./config.js";
import {
  parseRecommendationsJson,
  formatQueuedTaskSummary,
  readSelfHealAutoConfirm,
  resolveAutoConfirm,
  runConfirmationPrompt,
} from "./self-heal-confirm.js";
import { resolveCommandTimeout, subcommandOf, withCommandTimeout } from "./cli-timeout.js";
import { runCI } from "./ci.js";
import {
  runWeb,
  runHub,
  probeRecordedServer,
  readPidFile,
  isHubMarker,
  removePidFile,
  removePortFile,
  readAuthTokenFile,
  identifyTokenTarget,
} from "./web.js";
import { buildRefreshPlan, RefreshPlanError } from "./refresh-plan.js";
import { refreshSourcevisionDashboardArtifacts } from "./refresh-artifacts.js";
import {
  snapshotRefreshState,
  validateRefreshCompletion,
  rollbackRefreshState,
} from "./refresh-validate.js";
import { handleInstallSample, handleDestroySample } from "./sample-app.js";
import { runExtensions, terminalConfirm } from "./extensions-command.js";
import {
  approveOnFirstRun,
  EXTENSION_REFUSED_EXIT_CODE,
  listExtensionCommands,
  PROMPT_INTERRUPTED_EXIT_CODE,
  resolveExtensionCommand,
  resolveExtensionSidecar,
  runExtensionCommand,
  SIDECAR_LOG_DIRNAME,
  SIDECAR_LOG_FILENAME,
} from "./extension-dispatch.js";
import { extensionEnvironment, extensionStateDir, releaseExtensionConfig } from "./extension-env.js";
import { configCheckerByName, configCheckerFor } from "./extension-config-schema.js";

const CLI_ERROR_CODES = Object.freeze({
  NOT_INITIALIZED: "NDX_CLI_NOT_INITIALIZED",
  UNKNOWN_COMMAND: "NDX_CLI_UNKNOWN_COMMAND",
});
import {
  formatTypoSuggestion,
  getOrchestratorCommands,
  searchHelp,
  formatSearchResults,
  formatToolHelp,
  formatMainHelp,
  formatOrchestratorCommandHelp,
} from "./help.js";
import { setupAssistantIntegrations, formatInitReport, checkSkillTracking, formatSkillTrackingHints } from "./assistant-integration.js";
import { ensureGitattributesRules, MERGE_DRIVERS } from "./gitattributes-pins.js";
import { CLI_LOG_FILENAME } from "./cli-log.js";
import { recordCliName } from "./cli-identity.js";
import { generateTargetReadme } from "./readme-generator.js";
import {
  runGitPreflight,
  formatGitWarningLines,
  snapshotDirtyPaths,
  finishInitCommit,
  formatGitInitCommitLines,
  machineLocalIgnoreEntries,
} from "./git-preflight.js";
import { formatClaudeCliNotFoundError, moveDiscoveredClaudePath } from "./claude-integration.js";
import {
  formatInitBanner,
  formatRecap,
  createSpinner,
  createLineSplitter,
  throttleDebugLines,
  INIT_PHASES,
  bold,
  cyan,
  dim,
  green,
  red,
  yellow,
} from "./cli-brand.js";
import { runExport } from "./export.js";
import { keepsUnsaved, waitForKeepUnsaved } from "./keep-unsaved-stop.js";
import { ensureGitignoreEntry, ensureWebRuntimeIgnores } from "./gitignore.js";
import { relativeToRoot, resolveLayout } from "./layout.js";
import { initDirLabels, padInitDirLabel } from "./init-summary.js";
import { DEFAULT_MIGRATION_PLAN_OUT, hasV2Tree, isLegacyV1Project, runMigrateChain } from "./migrate-chain.js";
import { runMigrateLayout } from "./migrate-layout.js";
import {
  resolveInitLLMSelection,
  promptLLMSelection,
  validateInitFlags,
  SUPPORTED_PROVIDERS,
} from "./init-llm.js";
import {
  createChildProcessTracker,
  installTrackedChildProcessHandlers,
  treeKillSpawnOptions,
  terminateTreeByPid,
  watchParentProcess,
} from "./child-lifecycle.js";
import { startUpdateCheck, formatUpdateNotice } from "./update-check.js";
import { checkProjectStaleness, formatStalenessNotice, isAnalyzeOnlyProject } from "./stale-check.js";
import { formatNarrationStatus, readNarrationState } from "./narration-status.js";
import {
  COMMAND_EFFECTS,
  LAYOUT_TOKENS,
  prdTokenPaths,
  localizeEffects,
  resolveCommandEffects,
  shouldShowPreflight,
  formatPreflightBanner,
} from "./command-effects.js";
import { collectRunSummary, formatRunSummary } from "./run-summary.js";
import { resolveExistingDir } from "./resolve-existing-dir.js";
import {
  readRexTestCommand,
  resolveReviewerVendor,
  runCrossVendorReview,
  runReviewRounds,
  formatReviewBanner,
  assembleNdxContext,
  writeNdxContextFile,
  buildRemediationContext,
} from "./pair-programming.js";
import { runMcpShim } from "./mcp-shim.js";
import {
  collectInstallIdentity,
  formatInstallIdentity,
  formatWorkIdentityLine,
  readGitIdentity,
  shouldPrintWorkIdentity,
} from "./install-identity.js";

const __dir = dirname(fileURLToPath(import.meta.url));
process.env.NDX_CLI_PATH = fileURLToPath(import.meta.url);
const MONOREPO_ROOT = resolve(__dir, "../..");

// Advertise this CLI's own path to every child process. The web server's
// command triggers (refresh, ci, auth, self-heal, export) re-invoke ndx and
// need a path that works on analyzed projects that aren't this monorepo —
// the server cannot resolve @n-dx/core from its own module graph (core
// depends on web, so the reverse edge would be a cycle).
process.env.N_DX_CLI_PATH = fileURLToPath(import.meta.url);

/** Map monorepo directory names to npm package names. */
const PKG_NAMES = {
  "packages/rex": "@n-dx/rex",
  "packages/hench": "@n-dx/hench",
  "packages/sourcevision": "@n-dx/sourcevision",
  "packages/web": "@n-dx/web",
  "packages/graview": "@n-dx/graview",
};

const _require = createRequire(import.meta.url);

const SILENCED_DEPRECATION_CODES = new Set(["DEP0040"]);
const FILTER_INSTALLED = Symbol.for("n-dx.core.suppressKnownDeprecations.installed");

function suppressKnownDeprecations() {
  if (process[FILTER_INSTALLED]) {
    return;
  }

  const original = process.emitWarning;
  process.emitWarning = function filteredEmitWarning(warning, typeOrOptions, code, ctor) {
    let effectiveCode;
    let effectiveType;

    if (typeOrOptions && typeof typeOrOptions === "object") {
      effectiveCode = typeOrOptions.code;
      effectiveType = typeOrOptions.type;
    } else {
      effectiveType = typeof typeOrOptions === "string" ? typeOrOptions : undefined;
      effectiveCode = code;
    }

    if (
      effectiveType === "DeprecationWarning" &&
      effectiveCode !== undefined &&
      SILENCED_DEPRECATION_CODES.has(effectiveCode)
    ) {
      return;
    }

    Reflect.apply(original, process, [warning, typeOrOptions, code, ctor]);
  };

  process[FILTER_INSTALLED] = true;
}

suppressKnownDeprecations();
// Windows: no bare command (git, gh, cmd.exe) is looked up in a project's
// directory before PATH, in this process or any child it starts.
disableCwdCommandSearch();

/**
 * Resolve a package's CLI entry point.
 *
 * Strategy:
 * 1. Try the monorepo path (packages/<name>/package.json → bin field).
 *    This is the development / source-checkout path.
 * 2. Fall back to node_modules resolution (npm install path).
 *    Uses require.resolve to find the installed package's CLI entry.
 */
function resolveToolPath(pkgDir) {
  // 1. Monorepo path — works when running from source checkout or npm link
  const pkgPath = join(MONOREPO_ROOT, pkgDir, "package.json");
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
    if (typeof pkg.bin === "string") {
      return join(MONOREPO_ROOT, pkgDir, pkg.bin);
    }
    if (pkg.bin && typeof pkg.bin === "object") {
      const first = Object.values(pkg.bin)[0];
      if (first) return join(MONOREPO_ROOT, pkgDir, first);
    }
  } catch {
    // Not in monorepo — fall through to node_modules resolution
  }

  // 2. node_modules resolution — works when installed from npm
  const npmName = PKG_NAMES[pkgDir];
  if (npmName) {
    try {
      return _require.resolve(npmName + "/dist/cli/index.js");
    } catch {
      // Not installed either — fall through
    }
  }

  return join(MONOREPO_ROOT, pkgDir, "dist/cli/index.js");
}

/**
 * Resolve an arbitrary file within a package — monorepo path first,
 * then node_modules. Used for non-CLI entry points (build.js, dev.js).
 */
function resolvePackageFile(pkgDir, file) {
  const monoPath = join(MONOREPO_ROOT, pkgDir, file);
  if (existsSync(monoPath)) return monoPath;

  const npmName = PKG_NAMES[pkgDir];
  if (npmName) {
    try {
      return _require.resolve(npmName + "/" + file);
    } catch {
      // Not resolvable — fall through
    }
  }

  return join(pkgDir, file);
}

/**
 * Known error patterns mapped to user-friendly suggestions.
 * Each entry: [regex to match against the message, suggestion text].
 */
const ERROR_HINTS = [
  [/ENOENT.*\.(rex|hench|sourcevision)/, "Run 'ndx init' to set up the project."],
  [/ENOENT.*prd\.json/, "Run 'ndx init' to create the initial PRD."],
  [/ENOENT.*config\.json/, "Run 'ndx init' to create default configuration."],
  [/EACCES/, "Check file permissions for the project directory."],
  [/Unexpected token/, "A JSON file may be corrupted. Check for syntax errors or re-initialize with 'ndx init'."],
  [/EADDRINUSE/, "The port is already in use. Try a different port with --port=N."],
];

/**
 * Format an error for CLI output — user-friendly with optional hint.
 * Never shows stack traces unless --debug is active (see cliDebug).
 */
function formatError(err) {
  const message = err instanceof Error ? err.message : String(err);
  const errorLabel = red("Error:");
  let formatted;
  // If the error already has a suggestion (e.g. from a CLIError-like object), use it
  if (err && err.suggestion) {
    formatted = `${errorLabel} ${message}\nHint: ${err.suggestion}`;
  } else {
    formatted = `${errorLabel} ${message}`;
    for (const [pattern, suggestion] of ERROR_HINTS) {
      if (pattern.test(message)) {
        formatted = `${errorLabel} ${message}\nHint: ${suggestion}`;
        break;
      }
    }
  }
  if (cliDebug && err instanceof Error && err.stack) {
    formatted += `\n\n${err.stack}`;
  }
  return formatted;
}

class ExitRequest extends Error {
  constructor(code) {
    super(`Exit requested with code ${code}`);
    this.code = code;
  }
}

const childTracker = createChildProcessTracker({ treeKill: true });
let exitPromise = null;

/**
 * Background update-check promise started early in main(). flushAndExit()
 * races it against a short timeout to display the notice without delaying exit.
 */
let pendingUpdateCheck = null;

/** True when the user passed --quiet / -q — update notice is suppressed. */
let updateCheckQuiet = false;

/**
 * True when the user passed --verbose / --debug — enables a periodic
 * "still running" heartbeat in run() while awaiting a spawned child, so a
 * hung child can be told apart from a slow one. Set early in main().
 */
let cliVerbose = false;

/** True when the user passed --debug — formatError() appends the stack trace. */
let cliDebug = false;

/**
 * Stale-check result set before command dispatch.
 * null = check not run (init/help/version commands, or quiet mode).
 * @type {import("./stale-check.js").StaleDetail[] | null}
 */
let staleCheckResult = null;

/**
 * Commands that skip the stale check — either they have no project context
 * (help, version, which) or they are about to fix staleness (init).
 *
 * `which` reports what is installed; appending a staleness notice to it would
 * mix a diagnosis of the project into an answer about the CLI, which is exactly
 * the confusion the command exists to remove.
 */
// `mcp` joins them for a different reason than the rest: it speaks a protocol
// on stdout, and a stale-project notice printed there desynchronises the
// editor's parser for the whole session.
const STALE_CHECK_SKIP_COMMANDS = new Set(["init", "help", "version", "which", "auth", "hub", "mcp", "extensions"]);

/**
 * Spawn options that make each child tree-killable by the tracker. Owned by
 * child-lifecycle.js so this file does not test `process.platform` itself — the
 * platform difference (POSIX needs `detached: true` for a process group;
 * Windows needs nothing) is the termination layer's business, not the CLI's.
 */
const SPAWN_DETACHED = treeKillSpawnOptions();

/**
 * `windowsHide` unless this process has a terminal. The dashboard spawns
 * `ndx work` and self-heal detached on Windows (parentWatch), which leaves this
 * process with no console at all, so a child started without the flag (hench,
 * with inherited stdio) is handed a new, visible console window that stays up
 * for the whole run, and closing it kills the run. With the flag that console
 * is hidden, and everything below it inherits the hidden one. In a terminal the
 * child shares the operator's console as before. `tests/e2e/watched-child-console.test.js`.
 */
function spawnTracked(command, args, options) {
  return childTracker.register(spawn(command, args, { ...SPAWN_DETACHED, windowsHide: !process.stdout.isTTY, ...options }));
}

function exitWithCleanup(code = 0) {
  throw new ExitRequest(code);
}

async function flushAndExit(code = 0) {
  if (!exitPromise) {
    exitPromise = (async () => {
      signalHandlers.dispose();
      await keepUnsavedRun?.stop();
      await childTracker.cleanup();

      // Show update notice when a newer version is available.
      // Race against 500 ms so a slow or firewalled network never delays exit.
      // Written to stderr so JSON stdout output stays machine-parseable.
      if (code === 0 && !updateCheckQuiet && pendingUpdateCheck) {
        try {
          const updateInfo = await Promise.race([
            pendingUpdateCheck,
            new Promise((r) => setTimeout(() => r(null), 500)),
          ]);
          if (updateInfo) {
            process.stderr.write(formatUpdateNotice(updateInfo) + "\n");
          }
        } catch {
          // Never block exit for update-check errors.
        }
      }

      // Show staleness notice when one or more tool directories are missing.
      // Written to stderr so JSON stdout output stays machine-parseable.
      if (code === 0 && !updateCheckQuiet && staleCheckResult && staleCheckResult.length > 0) {
        try {
          process.stderr.write(formatStalenessNotice(staleCheckResult) + "\n");
        } catch {
          // Never block exit for stale-check display errors.
        }
      }

      // Drain stdout/stderr before exiting so piped output isn't truncated
      await new Promise((resolve) => {
        const done = () => { if (--pending === 0) resolve(); };
        let pending = 2;
        if (process.stdout.writableFinished) done(); else process.stdout.end(done);
        if (process.stderr.writableFinished) done(); else process.stderr.end(done);
      });
      process.exit(code);
    })();
  }

  return exitPromise;
}

function run(script, args, extraEnv = {}) {
  const scriptPath = isAbsolute(script) ? script : resolve(MONOREPO_ROOT, script);

  // Build-artifact guard: when the resolved script is a packages/*/dist/* path
  // (monorepo dev mode) and the file is missing, dist was wiped or never built.
  // A source-linked checkout rebuilds the package and carries on; an install
  // with no source says it is incomplete, rather than letting Node throw
  // MODULE_NOT_FOUND.
  if (
    scriptPath.startsWith(MONOREPO_ROOT) &&
    /[/\\]packages[/\\][^/\\]+[/\\]dist[/\\]/.test(scriptPath) &&
    !existsSync(scriptPath)
  ) {
    return ensureSourceBuild(scriptPath).then((built) => {
      if (built.ok) return spawnScript(scriptPath, args, extraEnv);
      const rel = scriptPath.slice(MONOREPO_ROOT.length + 1);
      console.error(`${red("Error:")} Build artifact missing: ${rel}`);
      console.error(built.message);
      return 1;
    });
  }
  return spawnScript(scriptPath, args, extraEnv);
}

/**
 * Set while hench runs with `--keep-unsaved`: this process then waits for its
 * clean-up, whatever ends it ({@link flushAndExit}).
 */
let keepUnsavedRun = null;

/** {@link waitForKeepUnsaved} for `child`, in place of this process's own signal handlers. */
function waitWithSignals(child) {
  // Before the others go: a signal that came during the spawn is lost when nothing listens in between.
  const waiting = waitForKeepUnsaved(child, { kill: () => void childTracker.kill(child) });
  signalHandlers.dispose();
  keepUnsavedRun = waiting;
  void waiting.ended.then(() => {
    keepUnsavedRun = null;
    if (waiting.exitCode() === undefined) signalHandlers = installSignalHandlers();
  });
  return waiting;
}

/** Run one tool script as a tracked child with inherited stdio; resolves its exit code. */
async function spawnScript(scriptPath, args, extraEnv) {
  let waiting = null;
  const exitCode = await new Promise((res) => {
    const child = spawnTracked(process.execPath, [scriptPath, ...args], {
      stdio: "inherit",
      env: { ...childEnv(), ...extraEnv },
    });

    let heartbeat = null;
    if (cliVerbose) {
      const label = scriptPath.match(/packages[/\\]([^/\\]+)[/\\]/)?.[1] ?? scriptPath;
      const startedAtMs = Date.now();
      heartbeat = setInterval(() => {
        const elapsedSec = Math.round((Date.now() - startedAtMs) / 1000);
        console.error(dim(`  … waiting on ${label} (pid ${child.pid}, ${elapsedSec}s elapsed)`));
      }, 30_000);
    }

    if (scriptPath === resolve(MONOREPO_ROOT, tools.hench) && keepsUnsaved(args)) waiting = waitWithSignals(child);

    child.on("close", (code) => {
      if (heartbeat) clearInterval(heartbeat);
      res(code ?? 1);
    });
  });
  const signalExitCode = waiting?.exitCode();
  if (signalExitCode !== undefined) exitWithCleanup(signalExitCode);
  return exitCode;
}

/**
 * Environment for spawned sub-CLIs: the ambient environment plus any BETA
 * experimental flags the project has enabled.
 *
 * The decision itself lives in config.js's `experimentalEnv` so it is pure and
 * testable; this only applies it. Resolved once per run rather than per spawn,
 * because `run()` is called for every sub-CLI and the value cannot change mid-run.
 */
function childEnv() {
  return Object.keys(experimentalEnvFragment).length > 0
    ? { ...process.env, ...experimentalEnvFragment }
    : process.env;
}

/**
 * ndx commands that spawn rex more than once, directly or through hench and the
 * dashboard server. Each prints rex's v1 deprecation
 * notice once itself and silences rex for its children. A delegated rex
 * command (`ndx rex …`, `ndx validate`) is one spawn, so rex prints its own.
 */
const LEGACY_NOTICE_COMMANDS = new Set([
  "ci", "status", "plan", "add", "recommend", "refresh", "work", "analyze", "self-heal", "start", "web",
  "pair-programming", "bicker",
]);

/**
 * Environment for the hench agent run that `ndx work`, `ndx self-heal` and
 * `ndx pair-programming` spawn. NDX_AGENT_RUN marks the run so `ndx migrate` refuses inside it, and
 * the agent's shelled-out rex commands never print the v1 notice.
 */
const AGENT_RUN_ENV = { NDX_AGENT_RUN: "1", NDX_LEGACY_NOTICE: "off" };

/** Spawn `hench <args>` as an agent run; exits on a non-zero code. */
function runAgentOrDie(args) {
  return runOrDie(tools.hench, args, AGENT_RUN_ENV);
}

/** Mirrors rex's LEGACY_LAYOUT_NOTICE (`cli/legacy-layout-notice.ts`); core spawns rex and cannot import it. */
const LEGACY_LAYOUT_NOTICE =
  "Deprecated: this PRD uses the v1 layout (prd_tree/). Run 'ndx migrate' to move it to v2; the next release refuses v1 PRDs.";

/**
 * Print the v1 notice once for `command` on a v1 project at `dir` (`--quiet`
 * drops it, as in rex), then set NDX_LEGACY_NOTICE=off so every rex child
 * stays quiet.
 */
function noteLegacyLayoutOnce(command, dir) {
  if (!LEGACY_NOTICE_COMMANDS.has(command) || process.env.NDX_LEGACY_NOTICE === "off") return;
  if (!isLegacyV1Project(dir)) return;
  if (!updateCheckQuiet) console.error(LEGACY_LAYOUT_NOTICE);
  process.env.NDX_LEGACY_NOTICE = "off";
}

/**
 * Warn, once per process tree, when a `.ndx/` project also has a root
 * `.n-dx.json` or `.n-dx.local.json` that nothing reads — otherwise a setting
 * written there (a command timeout, say) silently never applies. Printed even
 * under `--quiet`: it explains behaviour the operator did not ask for.
 */
function noteIgnoredRootConfigOnce(dir) {
  if (process.env.NDX_IGNORED_CONFIG_NOTICE === "off") return;
  let warning = null;
  try {
    warning = ignoredRootConfigWarning(dir);
  } catch {
    // Best-effort, like the config read itself.
  }
  if (warning) console.error(warning);
  process.env.NDX_IGNORED_CONFIG_NOTICE = "off";
}

/** BETA experimental flags to forward to children. Empty unless opted in. */
let experimentalEnvFragment = {};

async function runOrDie(script, args, extraEnv) {
  const code = await run(script, args, extraEnv);
  if (code !== 0) exitWithCleanup(code);
}

function resolveDir(args) {
  for (let i = args.length - 1; i >= 0; i--) {
    if (!args[i].startsWith("-")) return args[i];
  }
  return process.cwd();
}

/**
 * The `[dir]` of a command whose first positional is something else — an item
 * id (`ndx move <id> [dir]`) or an event name (`ndx log <event> [dir]`).
 *
 * `resolveDir` cannot serve these: it takes the *last* positional, which with
 * no directory given is the id or event itself, so `ndx move abc --parent=def`
 * would look for a project at `./abc`. A directory is only present once there
 * is a second positional, which is exactly how the matching `rex` subcommands
 * read their own arguments — so the args are forwarded to rex unchanged and
 * this resolves the orchestrator's precondition alone.
 */
function resolveTrailingDir(args) {
  const positional = args.filter((a) => !a.startsWith("-"));
  return positional.length > 1 ? positional[positional.length - 1] : process.cwd();
}

function extractFlags(args) {
  return args.filter((a) => a.startsWith("-"));
}

/**
 * Pick out model-selection flags from an arg list so the orchestrator can
 * forward them into spawned `hench run` invocations. Recognizes the same
 * three flags accepted by `ndx init` and `hench run`:
 *   --model=…            vendor-neutral
 *   --claude-model=…     vendor-pinned (claude)
 *   --codex-model=…      vendor-pinned (codex)
 * Returns the original arg strings (preserving `--name=value` form) so they
 * can be spliced verbatim into a downstream argv.
 */
function extractModelFlags(args) {
  return args.filter(
    (a) =>
      a.startsWith("--model=") ||
      a.startsWith("--claude-model=") ||
      a.startsWith("--codex-model=") ||
      a.startsWith("--google-model=") ||
      a.startsWith("--google-light-model="),
  );
}

function extractInitProvider(args) {
  const providerFlag = args.find((a) => a.startsWith("--provider="));
  if (!providerFlag) return undefined;
  const value = providerFlag.slice("--provider=".length).trim().toLowerCase();
  return value;
}

function extractInitModel(args) {
  const modelFlag = args.find((a) => a.startsWith("--model="));
  if (!modelFlag) return undefined;
  return modelFlag.slice("--model=".length).trim();
}

function stripInitProviderFlag(args) {
  return args.filter((a) => !a.startsWith("--provider="));
}

function stripInitModelFlag(args) {
  return args.filter((a) => !a.startsWith("--model="));
}

/**
 * Read the git-repository consent flags accepted by `ndx init`.
 *
 * `--git` / `--no-git` answer the git preflight prompt up front, which is the
 * only way a run without a TTY can create a repository: the prompt never fires
 * when stdio is piped, so the dashboard's setup wizard (which asks the question
 * in the browser) and scripted inits would otherwise always land on the
 * "not a git repository" warning.
 *
 * @param {string[]} args
 * @returns {boolean|undefined} true for --git, false for --no-git, undefined when neither is present.
 */
function extractInitGitConsent(args) {
  const wantsGit = args.includes("--git");
  const refusesGit = args.includes("--no-git");
  if (wantsGit && refusesGit) {
    console.error("Error: --git and --no-git cannot be combined.");
    exitWithCleanup(1);
  }
  if (wantsGit) return true;
  if (refusesGit) return false;
  return undefined;
}

function stripInitGitFlags(args) {
  return args.filter((a) => a !== "--git" && a !== "--no-git" && a !== "--no-commit");
}

/**
 * `ndx init --no-llm`: static-only init for batch runs. No vendor CLI is
 * spawned, no model is called and nothing goes over the network; init's own
 * analyze is `--fast` already. The flag is init's, never forwarded.
 */
const INIT_NO_LLM_FLAG = "--no-llm";

/**
 * `ndx init --readme`: generate a README for the project (README.md, or
 * README.proposed.md beside an existing one). Without it init writes neither.
 * The flag is init's, never forwarded.
 */
const INIT_README_FLAG = "--readme";

/** The one line `ndx init --no-llm` prints about what it left out. */
const INIT_NO_LLM_NOTICE =
  "--no-llm: skipped the vendor auth check, the claude CLI lookup for MCP registration and the update check.";

function extractInitClaudeModel(args) {
  const flag = args.find((a) => a.startsWith("--claude-model="));
  if (!flag) return undefined;
  return flag.slice("--claude-model=".length).trim();
}

function extractInitCodexModel(args) {
  const flag = args.find((a) => a.startsWith("--codex-model="));
  if (!flag) return undefined;
  return flag.slice("--codex-model=".length).trim();
}

function extractInitGoogleModel(args) {
  const flag = args.find((a) => a.startsWith("--google-model="));
  if (!flag) return undefined;
  return flag.slice("--google-model=".length).trim();
}

function extractInitGoogleLightModel(args) {
  const flag = args.find((a) => a.startsWith("--google-light-model="));
  if (!flag) return undefined;
  return flag.slice("--google-light-model=".length).trim();
}

function stripInitVendorModelFlags(args) {
  return args.filter(
    (a) =>
      !a.startsWith("--claude-model=") &&
      !a.startsWith("--codex-model=") &&
      !a.startsWith("--google-model=") &&
      !a.startsWith("--google-light-model="),
  );
}

/**
 * Extract `--mcp-scope=local` from CLI args.
 *
 * `ndx init` defaults to the tracked, cwd-relative `.mcp.json` for MCP
 * registration. Passing `--mcp-scope=local` restores the legacy behaviour
 * of registering via `claude mcp add --scope local` — for people who
 * cannot rely on `.mcp.json` being picked up.
 *
 * @param {string[]} args
 * @returns {"local" | undefined}
 */
function extractInitMcpScope(args) {
  return args.includes("--mcp-scope=local") ? "local" : undefined;
}

/**
 * Extract `--assistants=<list>` flag value from CLI args.
 * Returns undefined when the flag is absent, or a Set of vendor names
 * when present (e.g. `--assistants=claude` → Set{"claude"}).
 *
 * @param {string[]} args
 * @returns {Set<string> | undefined}
 */
function extractAssistantsFlag(args) {
  const flag = args.find((a) => a.startsWith("--assistants="));
  if (!flag) return undefined;
  const raw = flag.slice("--assistants=".length).trim().toLowerCase();
  if (!raw) return undefined;
  return new Set(raw.split(",").map((s) => s.trim()).filter(Boolean));
}

/** All assistant-selection flags that should be stripped before passing to sub-inits. */
const ASSISTANT_FLAGS = ["--no-claude", "--no-codex", "--claude-only", "--codex-only"];

function stripAssistantFlags(args) {
  return args.filter((a) => !ASSISTANT_FLAGS.includes(a) && !a.startsWith("--assistants="));
}

/**
 * Returns true when the user explicitly passed any assistant-selection flag.
 *
 * Used for backward-compatibility detection: when no flags are present and
 * the project already has assistant surfaces from a prior init, only the
 * existing surfaces are re-provisioned (rather than adding new ones).
 */
function hasExplicitAssistantFlags(args) {
  return args.some((a) => ASSISTANT_FLAGS.includes(a) || a.startsWith("--assistants="));
}

/**
 * Resolve which assistants are enabled from the init CLI flags.
 *
 * Priority: --assistants= > --claude-only / --codex-only > --no-claude / --no-codex > default (both)
 *
 * @param {string[]} rest  Raw CLI args after the command name
 * @returns {{ claude: boolean, codex: boolean }}
 */
function resolveAssistantFlags(rest) {
  // --assistants= takes highest priority
  const assistantsSet = extractAssistantsFlag(rest);
  if (assistantsSet) {
    return {
      claude: assistantsSet.has("claude"),
      codex: assistantsSet.has("codex"),
    };
  }

  // Exclusive convenience flags
  if (rest.includes("--claude-only")) return { claude: true, codex: false };
  if (rest.includes("--codex-only")) return { claude: false, codex: true };

  // Individual skip flags
  return {
    claude: !rest.includes("--no-claude"),
    codex: !rest.includes("--no-codex"),
  };
}

function showInitBanner() {
  console.log(formatInitBanner());
}

/**
 * Read active LLM vendor from .n-dx.json.
 * Returns undefined when unset or config file is missing/invalid.
 */
function readLLMVendor(dir) {
  const configPath = resolveLayout(dir).configFile;
  if (!existsSync(configPath)) return undefined;
  try {
    const data = JSON.parse(readFileSync(configPath, "utf-8"));
    const vendor = data?.llm?.vendor;
    return typeof vendor === "string" && SUPPORTED_PROVIDERS.includes(vendor) ? vendor : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read configured LLM model for a given vendor from .n-dx.json.
 * Returns undefined when unset or config file is missing/invalid.
 */
function readLLMModel(dir, vendor) {
  if (!vendor) return undefined;
  const configPath = resolveLayout(dir).configFile;
  if (!existsSync(configPath)) return undefined;
  try {
    const data = JSON.parse(readFileSync(configPath, "utf-8"));
    const model = data?.llm?.[vendor]?.model;
    return typeof model === "string" && model.length > 0 ? model : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read local LLM server host and port from .n-dx.json.
 * Returns defaults (localhost:1234) when unset or config file is missing/invalid.
 */
function readLocalConfig(dir) {
  const configPath = resolveLayout(dir).configFile;
  if (!existsSync(configPath)) return { host: "localhost", port: 1234 };
  try {
    const data = JSON.parse(readFileSync(configPath, "utf-8"));
    return {
      host: data?.llm?.local?.host || "localhost",
      port: data?.llm?.local?.port || 1234,
    };
  } catch {
    return { host: "localhost", port: 1234 };
  }
}

/**
 * Record the current @n-dx/core version in .n-dx.json as `_initVersion`.
 * Called at the end of `ndx init` so subsequent stale-check runs can
 * report which version the project was initialized with.
 * Errors are silently ignored — this is best-effort metadata.
 *
 * @param {string} dir  Project root directory.
 * @param {string} version  Current @n-dx/core version string.
 */
function recordInitVersion(dir, version) {
  const configPath = resolveLayout(dir).configFile;
  try {
    let data = {};
    if (existsSync(configPath)) {
      try { data = JSON.parse(readFileSync(configPath, "utf-8")); } catch { /* ignore */ }
    }
    data._initVersion = version;
    writeFileSync(configPath, JSON.stringify(data, null, 2) + "\n", "utf-8");
  } catch {
    // Non-fatal — failure to record version doesn't affect init outcome.
  }
}

/**
 * Record the n-dx version that ran init and the CLI name the project uses.
 * Both go to the project config file, so this runs before the init commit.
 *
 * @param {string} dir
 */
function recordInitIdentity(dir) {
  try {
    const { version } = JSON.parse(readFileSync(join(__dir, "package.json"), "utf-8"));
    recordInitVersion(dir, version);
  } catch { /* non-fatal */ }
  recordCliName(dir);
}

/**
 * The tool directories `requireInit` accepts, and the {@link Layout} field that
 * holds each one.
 *
 * Callers name the *tool*, not the folder: `.rex` is one layout's answer to
 * "where is rex's state", and a project on the `.ndx/` layout has none. A call
 * site that kept the literal would report a correctly initialized project as
 * uninitialized, which is the failure this indirection exists to prevent.
 */
const INIT_REQUIREMENTS = Object.freeze({
  rex: "rexDir",
  hench: "henchDir",
  sourcevision: "sourcevisionDir",
});

/**
 * Check that required tool directories exist before running orchestration
 * commands. Provides a clear, actionable error message suggesting `ndx init`.
 *
 * @param {string} dir  Project root.
 * @param {Array<keyof typeof INIT_REQUIREMENTS>} tools  Tools whose state must be present.
 */
function requireInit(dir, tools) {
  const layout = resolveLayout(dir);
  const missing = tools
    .map((tool) => layout[INIT_REQUIREMENTS[tool]])
    .filter((path) => !existsSync(path))
    // Named the way the operator would have to type them, so the message points
    // at `.ndx/rex` on a project that keeps its state there.
    .map((path) => relativeToRoot(layout, path));
  if (missing.length > 0) {
    console.error(`Error: [${CLI_ERROR_CODES.NOT_INITIALIZED}] Missing ${missing.join(", ")} in ${dir}`);
    console.error(`Hint: Run 'ndx init ${dir === process.cwd() ? "" : dir}' to set up the project.`.trimEnd());
    exitWithCleanup(1);
  }
}

// config is excluded from orchestrator help: config.js has its own
// comprehensive --help handler that documents all per-package keys, types,
// and examples.

/**
 * Show per-command help for an orchestration command.
 * Returns true if help was shown, false otherwise.
 */
function showCommandHelp(command) {
  const text = formatOrchestratorCommandHelp(command);
  if (!text) return false;
  console.log(text);
  return true;
}

/**
 * Detect and cleanly terminate any running dashboard process before refresh.
 *
 * Reads the `.n-dx-web.pid` file, checks if the recorded process is alive, and
 * terminates it gracefully (SIGTERM → SIGKILL fallback) so the refresh does not
 * race against a live server that is serving the files being rebuilt.
 *
 * @param {string} absDir  Absolute project directory (contains `.n-dx-web.pid`)
 * @returns {Promise<{status:"none"|"stale"|"hub"|"stopped"|"stop-failed", pid?: number, port?: number, projectId?: string}>}
 */
async function detectAndCleanConflictingDashboard(absDir) {
  const info = await readPidFile(absDir);
  if (!info) {
    return { status: "none" };
  }

  // A hub registration: the pid is the hub's, which serves every registered
  // project. It is not this directory's server to stop, and it does not
  // rebuild this directory's assets, so there is no race to avoid.
  if (isHubMarker(info)) {
    return { status: "hub", pid: info.pid, port: info.port, projectId: info.projectId };
  }

  // Probe before delegating. The shared primitive reports a boolean, but "not
  // permitted" is a different user-facing outcome from "stopped", so the
  // distinction has to be drawn here where the status is decided.
  const state = await probeRecordedServer(absDir, info);
  if (state === "gone") {
    // Stale PID file from a previously crashed/killed server (or its pid since
    // reused by a process that is not a server) — clean up silently.
    await removePidFile(absDir);
    await removePortFile(absDir);
    return { status: "stale", pid: info.pid, port: info.port };
  }
  if (state === "foreign") {
    // Another account's live server: not ours to signal.
    return { status: "stop-failed", pid: info.pid, port: info.port };
  }

  // Live process — terminate gracefully.
  const gracePeriodMs = Number(process.env.N_DX_STOP_GRACE_MS ?? 2_000);

  // Terminate the server AND its children through the shared contract, so this is
  // not a third copy of the SIGTERM → grace → SIGKILL sequence. On Windows this is
  // what stops `rex analyze` / `hench run` children being orphaned by a stop.
  //
  // The result is deliberately not consulted — see the contract on
  // terminateTreeByPid. Reporting stop-failed on a signallable pid would be
  // wrong; the ownership probe above is where a real failure is detected, and it runs
  // BEFORE the kill for exactly that reason.
  await terminateTreeByPid(info.pid, { forceKillTimeoutMs: gracePeriodMs });

  await removePidFile(absDir);
  await removePortFile(absDir);
  return { status: "stopped", pid: info.pid, port: info.port };
}

const REFRESH_STEP_ORDER = {
  "sourcevision-analyze": 1,
  "sourcevision-dashboard-artifacts": 2,
  "sourcevision-pr-markdown": 3,
  "web-build": 4,
};

function printRefreshStepTransition(kind, status, detail) {
  const prefix = `${cyan("[refresh]")} ${bold(kind)} ->`;
  if (status === "skipped") {
    console.log(`${prefix} ${dim(`skipped (${detail})`)}`);
    return;
  }
  if (status === "failed") {
    console.log(`${prefix} ${red(`failed (${detail})`)}`);
    return;
  }
  console.log(`${prefix} ${status}`);
}

function printRefreshStepSummary(stepStatuses) {
  const combined = [...stepStatuses]
    .sort((a, b) => (REFRESH_STEP_ORDER[a.kind] ?? 99) - (REFRESH_STEP_ORDER[b.kind] ?? 99));

  console.log(bold("Refresh step summary:"));
  for (const step of combined) {
    if (step.status === "succeeded") {
      console.log(`- ${step.kind}: ${green("succeeded")}`);
      continue;
    }
    if (step.status === "failed") {
      console.log(`- ${step.kind}: ${red(`failed (${step.detail})`)}`);
      continue;
    }
    console.log(`- ${step.kind}: ${dim(`skipped (${step.detail})`)}`);
  }
}

function readRunningServerPort(dir) {
  const portPath = resolveLayout(dir).webPortFile;
  if (!existsSync(portPath)) return null;
  try {
    const raw = readFileSync(portPath, "utf-8");
    const port = parseInt(raw.trim(), 10);
    if (isNaN(port) || port < 1 || port > 65535) return null;
    return port;
  } catch {
    return null;
  }
}

async function signalLiveReload(dir) {
  const port = readRunningServerPort(dir);
  if (!port) {
    return {
      attempted: false,
      success: false,
      message: "Live reload: skipped (no running dashboard server detected).",
    };
  }
  const restartCommand = `ndx start stop "${resolve(dir)}" && ndx start "${resolve(dir)}"`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  try {
    // The hub and a project server both answer 401 without the per-user token
    // unless auth is off. The port comes from a file in the project, so the
    // token goes only to a listener identified as this user's own server.
    const token = readAuthTokenFile();
    if (token) {
      const target = await identifyTokenTarget(port, resolve(dir));
      if (!target.ok) {
        return {
          attempted: false,
          success: false,
          message:
            `Live reload: skipped (${target.reason}; nothing was sent to :${port}).\n`
            + `Restart required: ${restartCommand}`,
        };
      }
    }
    const res = await fetch(`http://127.0.0.1:${port}/api/reload`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "X-Ndx-Token": token } : {}) },
      // `dir` lets the hub, which serves several projects on one port, forward
      // the signal to the server for this directory. A single-project server
      // ignores it.
      body: JSON.stringify({ source: "ndx refresh", dir: resolve(dir) }),
      signal: controller.signal,
    });

    if (res.status === 404 || res.status === 405) {
      return {
        attempted: true,
        success: false,
        message:
          `Live reload: unavailable on :${port} (server does not support reload signaling).\n`
          + `Restart required: ${restartCommand}`,
      };
    }

    if (!res.ok) {
      return {
        attempted: true,
        success: false,
        message:
          `Live reload: unavailable on :${port} (signaling failed: HTTP ${res.status}).\n`
          + `Restart required: ${restartCommand}`,
      };
    }

    let wsClients = null;
    try {
      const data = await res.json();
      wsClients = typeof data?.websocketClients === "number" ? data.websocketClients : null;
    } catch {
      // ignore malformed success payload
    }

    return {
      attempted: true,
      success: true,
      message: wsClients === null
        ? `Live reload: attempted on :${port} and succeeded.`
        : `Live reload: attempted on :${port} and succeeded (${wsClients} WebSocket client${wsClients === 1 ? "" : "s"} notified).`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      attempted: true,
      success: false,
      message: `Live reload: unavailable on :${port} (signaling failed: ${detail}).\nRestart required: ${restartCommand}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Register the merge drivers in the repository's git config, so the merge
 * attributes pinned by `ensureGitattributesRules` resolve: `merge=rex-prd` to
 * `rex merge-driver` (three-way, frontmatter-aware merge of PRD markdown) and
 * `merge=rex-state` to `rex merge-state` (v2 `state.yaml`, rows by item id).
 *
 * Idempotent and respectful: an already-set `merge.<name>.driver` (including
 * a user-customized command) is left untouched. Outside a git repository, or
 * with git unavailable, this is a silent no-op — init must not fail over an
 * optional registration.
 */
function ensureMergeDriverRegistered(dir) {
  const gitOpts = { cwd: dir, stdio: "pipe", timeout: 15_000 };
  try {
    execFileSync("git", ["rev-parse", "--is-inside-work-tree"], gitOpts);
  } catch {
    return; // not a git repo (or no git) — nothing to register
  }

  for (const { name, driver } of MERGE_DRIVERS) {
    try {
      const existing = execFileSync("git", ["config", "--get", driver.key], gitOpts).toString().trim();
      if (existing) continue; // already registered — a customized command wins
    } catch {
      // Unset — register below.
    }

    try {
      execFileSync("git", ["config", name.key, name.value], gitOpts);
      execFileSync("git", ["config", driver.key, driver.value], gitOpts);
    } catch {
      // Best-effort: a failed git config write must not fail init.
    }
  }
}

// ── Command handlers ─────────────────────────────────────────────────────────

function handleVersion(rest) {
  // `--version --verbose` is the same report as `ndx which`: the bare version is
  // identical across every checkout and install, so the moment someone asks for
  // more detail, what they want is which copy is running.
  if (rest.includes("--verbose") || rest.includes("--debug")) {
    handleWhich(rest);
    return;
  }
  const { version } = JSON.parse(readFileSync(join(__dir, "package.json"), "utf-8"));
  if (rest.includes("--json")) {
    console.log(JSON.stringify({ version }));
  } else {
    console.log(version);
  }
  exitWithCleanup(0);
}

/**
 * `ndx which [dir]` — report which copy of n-dx is running.
 *
 * Always exits 0. Every field degrades to a known value rather than an error:
 * a missing git binary or a non-repo install simply has no git identity. The
 * command exists to answer a question when something is already confusing, so
 * it must not itself become another thing that can fail.
 */
function handleWhich(rest) {
  const { version } = JSON.parse(readFileSync(join(__dir, "package.json"), "utf-8"));
  const info = collectInstallIdentity({
    version,
    // Derived from import.meta.url rather than read back from NDX_CLI_PATH:
    // that variable is exported for children and could be inherited from an
    // unrelated parent, which is exactly the confusion this command resolves.
    cliPath: fileURLToPath(import.meta.url),
    projectDir: resolveDir(rest),
    argvPath: process.argv[1] ?? null,
  });

  if (rest.includes("--json")) {
    console.log(JSON.stringify(info, null, 2));
  } else {
    console.log(formatInstallIdentity(info));
  }
  exitWithCleanup(0);
}

/**
 * Run a sub-package init command, capturing output instead of streaming it.
 * Returns { code, stdout, stderr }.
 *
 * @param {string} toolPath
 * @param {string[]} args
 * @param {(chunk: string) => void} [onData]  Optional sink fed every raw
 *   stdout/stderr chunk as it arrives — lets callers surface the child's own
 *   progress messages live (under --verbose/--debug) without changing the
 *   buffered return contract used for error reporting.
 */
function runInitCapture(toolPath, args, onData) {
  return new Promise((resolve) => {
    const child = spawnTracked(process.execPath, [toolPath, ...args], {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, FORCE_COLOR: "0" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; onData?.(d.toString()); });
    child.stderr.on("data", (d) => { stderr += d; onData?.(d.toString()); });
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

/**
 * Parse and validate all init-specific flags from raw CLI args.
 * Exits with code 1 if any validation fails.
 *
 * @param {string[]} rest
 * @returns {{ providerFromFlag: string|undefined, modelFromFlag: string|undefined,
 *   claudeModelFromFlag: string|undefined, codexModelFromFlag: string|undefined,
 *   googleModelFromFlag: string|undefined,
 *   effectiveProvider: string|undefined, effectiveModel: string|undefined }}
 */
function parseInitFlagSet(rest) {
  const providerFromFlag = extractInitProvider(rest);
  const modelFromFlag = extractInitModel(rest);
  const claudeModelFromFlag = extractInitClaudeModel(rest);
  const codexModelFromFlag = extractInitCodexModel(rest);
  const googleModelFromFlag = extractInitGoogleModel(rest);
  const googleLightModelFromFlag = extractInitGoogleLightModel(rest);

  if (providerFromFlag !== undefined && !SUPPORTED_PROVIDERS.includes(providerFromFlag)) {
    console.error(`Error: Invalid provider "${providerFromFlag}". Expected one of: codex, claude, google, local.`);
    exitWithCleanup(1);
  }

  // Validate flag combinations (incompatible combos, unknown models)
  const validation = validateInitFlags({
    provider: providerFromFlag,
    model: modelFromFlag,
    claudeModel: claudeModelFromFlag,
    codexModel: codexModelFromFlag,
    googleModel: googleModelFromFlag,
    googleLightModel: googleLightModelFromFlag,
  });

  if (validation.errors.length > 0) {
    for (const err of validation.errors) {
      console.error(`Error: ${err}`);
    }
    process.exit(1);
  }

  for (const warn of validation.warnings) {
    console.warn(`Warning: ${warn}`);
  }

  // Validate --assistants= values early (value errors reported here; resolution happens later)
  const assistantsSet = extractAssistantsFlag(rest);
  if (assistantsSet) {
    const invalid = [...assistantsSet].filter((v) => !SUPPORTED_PROVIDERS.includes(v));
    if (invalid.length > 0) {
      console.error(`Error: Unknown assistant${invalid.length > 1 ? "s" : ""}: ${invalid.join(", ")}. Expected: claude, codex.`);
      process.exit(1);
    }
  }

  // Resolve effective provider:
  // A lone vendor-specific flag implies the provider (e.g. --claude-model=X → provider=claude).
  // When both vendor-specific flags are present, --provider is required to set the active vendor.
  const onlyClaudeModel = claudeModelFromFlag && !codexModelFromFlag && !googleModelFromFlag;
  const onlyCodexModel = codexModelFromFlag && !claudeModelFromFlag && !googleModelFromFlag;
  const onlyGoogleModel = googleModelFromFlag && !claudeModelFromFlag && !codexModelFromFlag;
  const effectiveProvider = providerFromFlag
    || (onlyClaudeModel ? "claude"
      : onlyCodexModel ? "codex"
        : onlyGoogleModel ? "google"
          : undefined);

  // The active model is the --model flag, or the vendor-specific flag matching the active provider.
  const effectiveModel = modelFromFlag
    || (effectiveProvider === "claude" ? claudeModelFromFlag : undefined)
    || (effectiveProvider === "codex" ? codexModelFromFlag : undefined)
    || (effectiveProvider === "google" ? googleModelFromFlag : undefined);

  return { providerFromFlag, modelFromFlag, claudeModelFromFlag, codexModelFromFlag, googleModelFromFlag, googleLightModelFromFlag, effectiveProvider, effectiveModel };
}

/**
 * Strip all init-specific flag prefixes from args before forwarding to sub-commands.
 * @param {string[]} rest
 * @returns {string[]}
 */
function buildInitArgs(rest) {
  return stripInitGitFlags(
    stripAssistantFlags(stripInitVendorModelFlags(stripInitModelFlag(stripInitProviderFlag(rest)))),
  ).filter((a) => a !== INIT_NO_LLM_FLAG && a !== INIT_README_FLAG);
}

/**
 * Repair known-numeric config values before sub-package inits read config.
 * Non-fatal — repair failure never blocks init.
 *
 * @param {string} dir
 * @param {boolean} quiet
 */
async function repairInitConfig(dir, quiet) {
  try {
    const { repairs } = await repairProjectConfig(dir);
    if (repairs.length > 0 && !quiet) {
      console.log(`Repaired ${repairs.length} config value${repairs.length === 1 ? "" : "s"} in .n-dx.json:`);
      for (const { path, from, to } of repairs) {
        console.log(`  ${path}: "${from}" → ${to}`);
      }
    }
  } catch {
    // Non-fatal — repair failure never blocks init.
  }
}

/**
 * Resolve which assistants are enabled for this init run.
 *
 * Applies backward-compatibility re-init detection when no explicit assistant
 * flags are present: if the project already has surfaces from a prior init,
 * only re-provision those surfaces (prevents Claude-only users from
 * unexpectedly receiving Codex artifacts on upgrade).
 *
 * @param {string[]} rest  Raw CLI args
 * @param {string} dir  Project directory
 * @returns {{ claude: boolean, codex: boolean }}
 */
function resolveInitAssistants(rest, dir) {
  let assistantEnabled = resolveAssistantFlags(rest);

  if (!hasExplicitAssistantFlags(rest)) {
    const claudePresent = existsSync(join(dir, ".claude")) || existsSync(join(dir, "CLAUDE.md"));
    const codexPresent = existsSync(join(dir, ".codex")) || existsSync(join(dir, ".agents")) || existsSync(join(dir, "AGENTS.md"));

    // When a prior init provisioned only one vendor, keep only that one enabled.
    if (claudePresent && !codexPresent) {
      assistantEnabled = { claude: true, codex: false };
    } else if (!claudePresent && codexPresent) {
      assistantEnabled = { claude: false, codex: true };
    }
  }

  return assistantEnabled;
}

/**
 * Run the LLM provider/model selection workflow for init.
 *
 * Reads existing config, shows the banner, prompts the user (when TTY),
 * and resolves source-labels for the summary. Non-TTY with no flag/config
 * returns { selectedProvider: undefined, llmSkipped: false } — the caller
 * must exit with a clear message in that case.
 *
 * @param {string} dir
 * @param {string|undefined} effectiveProvider
 * @param {string|undefined} effectiveModel
 * @param {boolean} quiet
 * @param {{ providerFromFlag?: string, claudeModelFromFlag?: string, codexModelFromFlag?: string, googleModelFromFlag?: string }} vendorFlags
 * @param {boolean} [noLlm]  `--no-llm`: never prompt (a local-vendor model
 *   prompt fetches the server's model list); flags and config decide alone.
 * @returns {Promise<{ selectedProvider: string|undefined, selection: object,
 *   llmSkipped: boolean, providerSource: string, modelSource: string }>}
 */
async function selectInitLLMProvider(dir, effectiveProvider, effectiveModel, quiet, vendorFlags = {}, noLlm = false) {
  const { providerFromFlag, claudeModelFromFlag, codexModelFromFlag, googleModelFromFlag } = vendorFlags;

  const existingVendor = readLLMVendor(dir);
  const existingModel = readLLMModel(dir, existingVendor);
  const existingModels = Object.fromEntries(
    ["claude", "codex", "google", "local"].map((vendor) => [vendor, readLLMModel(dir, vendor)]),
  );
  const resolution = resolveInitLLMSelection({
    flags: { provider: effectiveProvider, model: effectiveModel },
    existingConfig: { vendor: existingVendor, model: existingModel, models: existingModels },
    isTTY: process.stdin.isTTY === true && !noLlm,
  });

  if (!process.stdout.isTTY || quiet) showInitBanner();

  // Read local server host/port so the live model fetch uses the right address.
  const localConfig = readLocalConfig(dir);
  const selection = await promptLLMSelection(resolution, {
    existingModels,
    localHost: localConfig.host,
    localPort: localConfig.port,
  });
  const selectedProvider = selection.provider;
  const llmSkipped = selection.cancelled;

  if (llmSkipped) {
    console.log("LLM configuration skipped.");
  }

  // Map providerSource / modelSource to user-facing labels for the summary.
  const modelFlagLabel = (selection.model === claudeModelFromFlag && claudeModelFromFlag) ? "--claude-model"
    : (selection.model === codexModelFromFlag && codexModelFromFlag) ? "--codex-model"
      : (selection.model === googleModelFromFlag && googleModelFromFlag) ? "--google-model"
        : "--model";
  const vendorModelFlagCount = [claudeModelFromFlag, codexModelFromFlag, googleModelFromFlag].filter(Boolean).length;
  const providerFlagLabel = (!providerFromFlag && vendorModelFlagCount > 0)
    ? `--${claudeModelFromFlag && vendorModelFlagCount === 1 ? "claude"
        : codexModelFromFlag && vendorModelFlagCount === 1 ? "codex"
          : googleModelFromFlag && vendorModelFlagCount === 1 ? "google"
            : "vendor"}-model`
    : "--provider";
  const PROVIDER_SOURCE_LABELS = { flag: `from ${providerFlagLabel} flag`, config: "from existing config", prompt: "selected" };
  const MODEL_SOURCE_LABELS = { flag: `from ${modelFlagLabel} flag`, config: "from existing config", prompt: "selected" };
  const providerSource = PROVIDER_SOURCE_LABELS[selection.providerSource] ?? "selected";
  const modelSource = MODEL_SOURCE_LABELS[selection.modelSource] ?? "";

  // providerSourceKey is the raw resolver value ("flag" | "config" | "prompt").
  // providerSource is the display label ("from existing config", etc.) for the summary.
  return { selectedProvider, selection, llmSkipped, providerSource, modelSource, providerSourceKey: selection.providerSource };
}

/**
 * Run a single sub-package init phase, with spinner feedback in interactive mode.
 * Exits with code 1 on failure.
 *
 * @param {string} name  Phase key (matched against INIT_PHASES for spinner config)
 * @param {(spinner: ReturnType<typeof createSpinner>|null) => Promise<{code: number, stdout: string, stderr: string}>} work
 *   Receives the active spinner (or null when quiet) so long-running phases
 *   can surface live progress via spinner.update(...).
 * @param {string|undefined} detail  Optional text appended to the success spinner
 * @param {boolean} quiet
 */
async function runSubInitPhase(name, work, detail, quiet) {
  const phase = INIT_PHASES[name];
  if (!quiet && phase) {
    const spinner = createSpinner(phase.spinner);
    spinner.start();
    const result = await work(spinner);
    if (result.code !== 0) {
      spinner.fail(`${name} failed`);
      console.error(result.stderr || result.stdout);
      exitWithCleanup(1);
    }
    spinner.success(phase.success, detail);
  } else {
    const result = await work(null);
    if (result.code !== 0) {
      console.error(result.stderr || result.stdout);
      exitWithCleanup(1);
    }
  }
}

/**
 * Persist LLM vendor/model selection to .n-dx.json after sub-package inits.
 *
 * Skipped entirely when the user cancelled an interactive prompt — no partial
 * config should be written on cancellation. The llm.vendor write passes
 * --soft-preflight: the auth preflight still runs, but on failure it prints a
 * warning (to stderr, which stays visible here) and persists the vendor anyway
 * instead of aborting — so the selected vendor applies to all later commands and
 * the auth error surfaces clearly at actual use.
 *
 * @param {string} dir
 * @param {{ llmSkipped: boolean, selectedProvider: string|undefined,
 *   selectedModel: string|undefined, claudeModelFromFlag: string|undefined,
 *   codexModelFromFlag: string|undefined, googleModelFromFlag: string|undefined,
 *   noLlm?: boolean }} opts  `noLlm` writes the vendor with `--no-preflight`:
 *   the auth preflight spawns the vendor CLI or calls the vendor's API.
 */
async function persistInitLLMConfig(dir, { llmSkipped, selectedProvider, selectedModel, claudeModelFromFlag, codexModelFromFlag, googleModelFromFlag, googleLightModelFromFlag, providerSource, noLlm = false }) {
  if (!llmSkipped && selectedProvider) {
    const existingModel = readLLMModel(dir, selectedProvider);
    const origLog = console.log;
    console.log = () => {};
    try {
      // Skip the vendor write (and its auth preflight) when the provider
      // comes from existing config — it's already persisted and re-running
      // the preflight on every `ndx init` produces noisy auth warnings for
      // vendors the user hasn't configured yet (e.g. codex without login).
      if (providerSource !== "config") {
        await runConfig(["llm.vendor", selectedProvider, dir, noLlm ? "--no-preflight" : "--soft-preflight"]);
      }
      // Confirmation needs no write. In particular, do not restore an invalid
      // namespace pin that the vendor write just cleared with a diagnostic.
      if (selectedModel && selectedModel !== existingModel) {
        await runConfig([`llm.${selectedProvider}.model`, selectedModel, dir]);
      }
      // Persist vendor-specific models independently.
      // --claude-model always writes to llm.claude.model, --codex-model to
      // llm.codex.model, --google-model to llm.google.model, even when the
      // active vendor is different. This enables CI scripts that configure
      // multiple vendors in a single init call.
      if (claudeModelFromFlag && selectedProvider !== "claude") {
        await runConfig(["llm.claude.model", claudeModelFromFlag, dir]);
      }
      if (codexModelFromFlag && selectedProvider !== "codex") {
        await runConfig(["llm.codex.model", codexModelFromFlag, dir]);
      }
      if (googleModelFromFlag && selectedProvider !== "google") {
        await runConfig(["llm.google.model", googleModelFromFlag, dir]);
      }
      // --google-light-model pins the light-tier Gemini model (used for
      // analysis/classification). Always persisted to llm.google.lightModel.
      if (googleLightModelFromFlag) {
        await runConfig(["llm.google.lightModel", googleLightModelFromFlag, dir]);
      }
      // Local and Google vendors use the REST API loop — there is no CLI binary.
      // Auto-set hench.provider=api so hench doesn't fail at runtime with a
      // confusing "CLI mode not supported" error.
      if (selectedProvider === "local" || selectedProvider === "google") {
        await runConfig(["hench.provider", "api", dir]);
      }
    } finally {
      console.log = origLog;
    }
  }
}

/**
 * Print the post-init summary to stdout (static / non-TUI path).
 *
 * `dirLabel` carries the three tool directories as this project's layout
 * actually spells them — a fresh init writes `.ndx/rex/`, not `.rex/`.
 *
 * @param {{ dirLabel: Record<string, string>, svExists: boolean,
 *   rexExists: boolean, henchExists: boolean,
 *   llmSkipped: boolean, selectedProvider: string|undefined, selection: object,
 *   providerSource: string, modelSource: string, assistantResults: object,
 *   noLlm?: boolean }} opts
 */
function printStaticInitSummary({ dirLabel, svExists, rexExists, henchExists, llmSkipped, selectedProvider, selection, providerSource, modelSource, assistantResults, readmeResult, gitResult, gitCommitResult, skillTrackingHints, noLlm = false }) {
  const row = (label, exists) =>
    `  ${padInitDirLabel(label, dirLabel)}  ${exists ? "already exists (reused)" : "created"}`;
  console.log("");
  console.log("n-dx initialized");
  console.log(row(dirLabel.sourcevision, svExists));
  console.log(row(dirLabel.rex, rexExists));
  console.log(row(dirLabel.hench, henchExists));
  console.log("  LLM configuration");
  if (llmSkipped) {
    console.log("    Provider      skipped");
  } else if (!selectedProvider) {
    console.log("    Provider      not set");
  } else {
    console.log(`    Provider      ${selectedProvider} (${providerSource})`);
    const selectedModel = selection.model;
    if (selectedModel) {
      const modelLabel = modelSource ? `${selectedModel} (${modelSource})` : selectedModel;
      console.log(`    Model         ${modelLabel}`);
    } else {
      console.log("    Model         not set");
    }
  }
  if (noLlm) console.log("    Model features  not checked (--no-llm)");
  for (const line of formatInitReport(assistantResults, { activeVendor: selectedProvider })) {
    console.log(line);
  }
  for (const line of formatSkillTrackingHints(skillTrackingHints)) {
    console.log(line);
  }
  for (const line of formatReadmeSummaryLines(readmeResult)) {
    console.log(line);
  }
  for (const line of formatGitWarningLines(gitResult)) {
    console.log(line);
  }
  for (const line of formatGitInitCommitLines(gitCommitResult)) {
    console.log(line);
  }
  console.log("");
}

/**
 * Format the README generation result for the init summary.  Returns a
 * single line for the "proposed" mode pointing users at the diff, or an
 * empty array when no proposed file was written.
 *
 * @param {{ written?: boolean, mode?: string, path?: string,
 *   existingReadme?: string } | null | undefined} result
 * @returns {string[]}
 */
function formatReadmeSummaryLines(result) {
  if (!result || result.mode !== "proposed" || !result.path) return [];
  const proposed = basename(result.path);
  const existing = result.existingReadme || "the existing README";
  return [`  ${proposed} written — diff against ${existing} to merge.`];
}

/**
 * Decide which layout this `ndx init` writes, creating `.ndx/` when the project
 * is getting one.
 *
 * Three cases, and only one of them creates anything:
 *
 * - **Already on `.ndx/`** — nothing to decide, the container is the answer.
 * - **Has legacy state** — an initialized project keeps the layout it has.
 *   Re-running init is how people pick up new assistant surfaces and repaired
 *   config, and it must not turn into a migration nobody asked for; moving a
 *   project is `ndx migrate-layout`'s job, where it can snapshot first and
 *   `git mv` so history follows.
 * - **Neither** — a project with no n-dx state at all is a new project, and new
 *   projects start on the target layout.
 *
 * Creating the container is the *whole* mechanism. Every sub-CLI init spawned
 * below resolves its own paths from the project root, so `.ndx/` existing is
 * how rex, hench and sourcevision are told where to write — there is no flag to
 * thread and no way for one of them to disagree with another.
 *
 * @param {string} dir  Project root.
 * @returns {import("./layout.js").Layout} The layout the rest of init writes to.
 */
function establishInitLayout(dir) {
  const layout = chooseNewStateLayout(dir);
  if (layout.container) mkdirSync(layout.container, { recursive: true });
  return layout;
}

/**
 * The layout n-dx state should be created on, without creating anything: the
 * detected one when the project has `.ndx/` or any legacy state, else `.ndx/`.
 * {@link establishInitLayout} documents why; `ndx analyze` reuses the rule to
 * place its output folder in a project init never touched.
 *
 * @param {string} dir  Project root.
 * @returns {import("./layout.js").Layout}
 */
function chooseNewStateLayout(dir) {
  const detected = resolveLayout(dir);
  if (detected.mode === "ndx") return detected;

  const legacyState = [
    detected.rexDir,
    detected.henchDir,
    detected.sourcevisionDir,
    detected.configFile,
    detected.localConfigFile,
  ];
  if (legacyState.some((path) => existsSync(path))) return detected;

  return resolveLayout(dir, { mode: "ndx" });
}

/**
 * The git settings init writes for `layout`: the .gitignore entries for what
 * n-dx keeps machine-local or derived, the .gitattributes rules, and the
 * merge driver those rules name.
 *
 * @param {string} dir  Project root.
 * @param {import("./layout.js").Layout} layout
 */
function ensureInitGitSettings(dir, layout) {
  ensureGitignoreEntry(dir, relativeToRoot(layout, layout.localConfigFile));
  // `ndx export` writes ./ndx-export inside the project by default; the site
  // it produces carries PRD data and run summaries, so it must not be
  // committable by accident.
  ensureGitignoreEntry(dir, "ndx-export/");
  // The dashboard's pid/port markers and spend ledger are machine-local.
  ensureWebRuntimeIgnores(dir, layout);
  // Every vendor-CLI invocation appends to claude_commands.log in the project
  // (cli-log.js); left untracked it shows in every git status, and hench's
  // uncommitted-work gate refuses to complete a task over it.
  ensureGitignoreEntry(dir, `${CLI_LOG_FILENAME}*`);
  // The Graview projection is derived from the PRD, the analysis and the runs
  // and rebuilt by every `ndx graview` command, so it is never committed.
  ensureGitignoreEntry(dir, `${relativeToRoot(layout, layout.graviewDir)}/`);
  // The dashboard's pid/port/spend files and the analysis caches are rewritten
  // on every server start and analysis. Committed — by init's own commit, or a
  // user's first `git add .` — they dirty the tree again and block `ndx work`.
  for (const entry of machineLocalIgnoreEntries(dir)) ensureGitignoreEntry(dir, entry);
  ensureGitattributesRules(dir, layout);
  ensureMergeDriverRegistered(dir);
}

async function handleInit(rest) {
  const { effectiveProvider, effectiveModel, claudeModelFromFlag, codexModelFromFlag, googleModelFromFlag, googleLightModelFromFlag, providerFromFlag } = parseInitFlagSet(rest);

  const gitConsent = extractInitGitConsent(rest);
  const commitInit = !rest.includes("--no-commit");
  const readme = rest.includes(INIT_README_FLAG);
  const initArgs = buildInitArgs(rest);
  const dir = resolveDir(initArgs);
  const flags = extractFlags(initArgs);
  const quiet = flags.includes("--quiet") || flags.includes("-q");

  // What the user already had changed, before init writes anything: init
  // commits only the paths that changed after this point.
  const gitBefore = commitInit ? snapshotDirtyPaths(dir) : null;
  // Init writes n-dx's own config (.n-dx.json, .mcp.json, the assistant
  // settings). While a run holds that config, wait for it as `ndx config`
  // does: the run's backstop would revert init's writes and fail the run.
  await waitForConfigRun(dir);
  // Its writes are n-dx's, not ones a process outliving the last run made,
  // so the next `ndx work` does not refuse to start on them. Finished on any
  // exit too, so a partial init's writes are recorded as n-dx's as well.
  const ownConfigWrite = await beginOwnConfigWrite(dir);
  const finishOwnConfigWrite = () => ownConfigWrite.finish();
  process.once("exit", finishOwnConfigWrite);

  await repairInitConfig(dir, quiet);

  // Git preflight runs before any tool-directory setup so a declined prompt
  // does not leave the project half-initialized. The check is a pure
  // filesystem walk for `.git`; the prompt only surfaces when interactive and
  // neither --git nor --no-git already answered it.
  const gitResult = await runGitPreflight(dir, { quiet, consent: gitConsent });

  const noLlm = rest.includes(INIT_NO_LLM_FLAG);
  const assistantEnabled = resolveInitAssistants(rest, dir);
  const llmResult = await selectInitLLMProvider(dir, effectiveProvider, effectiveModel, quiet, {
    providerFromFlag, claudeModelFromFlag, codexModelFromFlag, googleModelFromFlag,
  }, noLlm);
  const { selectedProvider, selection, llmSkipped, providerSource, modelSource, providerSourceKey } = llmResult;
  if (noLlm) console.log(INIT_NO_LLM_NOTICE);

  // When no provider is available and it wasn't a user cancellation (e.g.
  // non-TTY with no flags or config), exit with a clear message. A `--no-llm`
  // batch init needs no provider: it leaves the vendor unset.
  if (!selectedProvider && !llmSkipped && !noLlm) {
    console.error("Init cancelled: no provider selected. Re-run 'ndx init' and choose 'codex', 'claude', 'google', or 'local'.");
    exitWithCleanup(1);
  }

  // Decide the layout before anything is written, and create the container
  // when this project is getting one: every sub-CLI spawned below resolves its
  // own paths from the project root, so `.ndx/` existing *is* how they are told
  // where to write. Nothing else is threaded through.
  const layout = establishInitLayout(dir);

  const dirLabel = initDirLabels(layout);
  const svExists = existsSync(layout.sourcevisionDir);
  const rexExists = existsSync(layout.rexDir);
  const henchExists = existsSync(layout.henchDir);
  ensureInitGitSettings(dir, layout);
  // Independent of the Claude integration and of how it finds Claude: a
  // claudePath an older init discovered and wrote into .hench/config.json
  // reads as a repository-chosen binary and leaves this checkout untrusted.
  moveDiscoveredClaudePath(dir);

  // ── Ink animated UI (TTY, non-quiet) vs static fallback ───────────
  // Ink owns sub-package inits, LLM config writes, assistant integrations,
  // and the recap.  When it succeeds, we record the init version and exit.
  // On Ink failure (missing deps, render error) we fall through to the
  // static path below. `--no-llm` always takes the static path: it is for
  // batch runs, and only that path threads the flag through.
  const useTUI = !quiet && !noLlm && process.stdout.isTTY === true;
  if (useTUI) {
    let inkResult;
    try {
      const { renderInit } = await import("./cli-ink.js");
      inkResult = await renderInit({
        dir,
        flags,
        provider: selectedProvider,
        providerSource,
        providerSourceKey,
        model: selection.model,
        modelSource,
        assistantEnabled,
        claudeModelFromFlag,
        codexModelFromFlag,
        llmSkipped,
        tools,
        runInitCapture,
        gitResult,
        gitBefore,
        commitInit,
        readme,
        // Runs before the init commit, so the identity it writes to the
        // config file is part of that commit rather than left dirty.
        recordIdentity: () => recordInitIdentity(dir),
      });
    } catch (err) {
      console.error(err?.message || err);
    }
    if (inkResult) {
      if (inkResult.code !== 0) {
        if (inkResult.error) console.error(inkResult.error);
        exitWithCleanup(1);
      }
      exitWithCleanup(0);
    }
  }

  // ── Static fallback (non-TTY, --quiet, or Ink unavailable) ────────
  await runSubInitPhase("sourcevision",
    async (spinner) => {
      // Under --verbose/--debug, forward sourcevision's own per-phase
      // progress (e.g. "[phase 1] Inventory...") into the spinner label
      // instead of silently discarding it — otherwise a slow analyze run
      // is indistinguishable from a hung one. Only debug()'s high-volume
      // timestamped lines are throttled (not the coarser info()/verbose()
      // checkpoints, which stay unthrottled) — a --debug firehose of
      // thousands of lines/sec would otherwise turn "redraw the spinner"
      // into the bottleneck that stalls draining the child's output pipe.
      const onData = cliVerbose && spinner
        ? createLineSplitter(throttleDebugLines((line) => spinner.update(`${INIT_PHASES.sourcevision.spinner} ${dim(line)}`), 100))
        : undefined;
      const initResult = await runInitCapture(tools.sourcevision, ["init", ...flags, dir], onData);
      if (initResult.code !== 0) return initResult;
      return runInitCapture(tools.sourcevision, ["analyze", "--fast", ...flags, dir], onData);
    },
    svExists ? `reused — ${dirLabel.sourcevision} already present` : undefined,
    quiet);
  await runSubInitPhase("rex",
    () => runInitCapture(tools.rex, ["init", ...flags, dir]),
    rexExists ? `reused — ${dirLabel.rex} already present` : undefined,
    quiet);
  await runSubInitPhase("hench",
    () => runInitCapture(tools.hench, ["init", ...flags, dir]),
    henchExists ? `reused — ${dirLabel.hench} already present` : undefined,
    quiet);

  await persistInitLLMConfig(dir, {
    llmSkipped, selectedProvider, selectedModel: selection.model,
    claudeModelFromFlag, codexModelFromFlag, googleModelFromFlag, googleLightModelFromFlag,
    providerSource: providerSourceKey,  // raw key ("flag"|"config"|"prompt"), not display label
    noLlm,
  });

  // Reflect any invalid namespace pin cleared by the config writer.
  if (!llmSkipped && selectedProvider) selection.model = readLLMModel(dir, selectedProvider);

  recordInitIdentity(dir);

  // `--readme` only: generate a target-repo README before assistant artifacts
  // so the user's project documentation reflects only their own
  // manifest/structure — not the n-dx tooling files written later in this phase.
  let readmeResult = null;
  if (readme) {
    try {
      readmeResult = generateTargetReadme(dir);
    } catch (err) {
      // Non-fatal — the rest of init does not depend on the README.
      console.error(`Warning: README generation failed: ${err?.message || err}`);
    }
  }

  const assistantResults = setupAssistantIntegrations(dir, assistantEnabled, { mcpScope: extractInitMcpScope(flags), noVendorCli: noLlm });

  // Warn if a generated assistant's skill directory is gitignored — its
  // ndx-* skills won't be committed, so cloned checkouts silently lack them
  // until re-init (the regression that caused #284).
  const skillTrackingHints = checkSkillTracking(dir, assistantEnabled);

  // Commit what init wrote — the baseline in a repository the preflight just
  // created, otherwise only the paths init changed — so the first `ndx work`
  // starts on a clean tree. Done AFTER all writes so the snapshot is complete.
  const gitCommitResult = finishInitCommit(dir, { gitResult, before: gitBefore, commit: commitInit, readme });
  process.removeListener("exit", finishOwnConfigWrite);
  ownConfigWrite.finish();

  printStaticInitSummary({
    dirLabel, svExists, rexExists, henchExists, llmSkipped, selectedProvider,
    selection, providerSource, modelSource, assistantResults, readmeResult,
    gitResult, gitCommitResult, skillTrackingHints, noLlm,
  });
  await reviewRepoTrustAfterInit(dir, rest, quiet);
  exitWithCleanup(0);
}

/**
 * The end-of-init review: what this checkout shipped as execution config,
 * and whether to trust it.
 *
 * A fresh clone can carry a `.hench/config.json`, `.rex/config.json` and
 * `.mcp.json` that widen what n-dx may execute, plus PRD items an autonomous
 * run would act on. `hench trust status` compares them to the defaults and
 * prints the review (spawned, as every hench call from here is — the trust
 * logic lives in `@n-dx/llm-client`, which the orchestration tier never
 * imports). When the repository deviates and we are interactive, ask once;
 * otherwise say how to accept later. Never trusts on `--yes`: an unattended
 * init is exactly the case where a widened config should stay clamped.
 *
 * @param {string} dir
 * @param {string[]} rest
 * @param {boolean} quiet
 */
async function reviewRepoTrustAfterInit(dir, rest, quiet) {
  let evaluation = null;
  try {
    const probe = await runInitCapture(tools.hench, ["trust", "status", "--format=json", dir]);
    if (probe.code === 0) evaluation = JSON.parse(probe.stdout);
  } catch {
    return;
  }
  if (!evaluation || typeof evaluation !== "object") return;

  // Nothing to review on a repository that matches the defaults: keep init's
  // summary short. Anything else prints the full review, including what the
  // checkout brought (PRD items, analysis, runs), so the user sees it once.
  // A test command keeps a baseline checkout reviewable: verify_criteria and
  // rex verify run it only once accepted, and the full report says so.
  if (evaluation.state === "baseline" && !evaluation.config?.testCommand && !quiet) {
    console.log("");
    console.log("Repository config: matches the defaults (nothing to trust).");
    return;
  }
  console.log("");
  await run(tools.hench, ["trust", "status", dir]);
  if (!evaluation.restricted) return;

  if (rest.includes("--yes") || rest.includes("-y") || !process.stdin.isTTY) {
    console.log("");
    console.log("Not trusting automatically. Review the findings above, then run: ndx trust accept .");
    return;
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  let accept = false;
  try {
    const answer = await rl.question("\nTrust this repository's execution config now? [y/N] ");
    accept = /^y(es)?$/i.test(answer.trim());
  } catch {
    accept = false;
  } finally {
    rl.close();
  }
  if (accept) {
    await run(tools.hench, ["trust", "accept", dir]);
  } else {
    console.log("Left untrusted: ndx work runs under the default guard until you run: ndx trust accept .");
  }
}

/**
 * `ndx trust [status|accept|revoke] [dir]` — delegates to `hench trust`.
 * Not gated on `requireInit`: a checkout can carry `.rex/config.json` or
 * `.mcp.json` with no `.hench/` at all, and that is exactly what it reviews.
 */
async function handleTrust(rest) {
  const code = await run(tools.hench, ["trust", ...rest]);
  exitWithCleanup(code);
}

/**
 * `ndx migrate-layout` — move an initialized project onto the `.ndx/` layout.
 *
 * No `requireInit`: the migration's own "nothing to migrate" message names the
 * paths it looked for, and a project on `.ndx/` already must report a no-op
 * rather than be told it is uninitialized — which is what `requireInit` would
 * say about a legacy project once the resolver had moved on.
 *
 * `runCapture` and `tools` are handed over rather than imported, the same way
 * `runCI` takes its spawn helpers: the module is orchestration tier and must
 * reach rex by spawning it.
 */
async function handleMigrateLayout(rest) {
  if (process.env.NDX_AGENT_RUN) {
    console.error("Error: ndx migrate-layout refuses inside an agent run (NDX_AGENT_RUN is set).");
    console.error("Hint: An operator runs the migration from their own shell.");
    exitWithCleanup(1);
  }
  const dir = resolveDir(rest);
  const code = await runMigrateLayout(dir, extractFlags(rest), { runCapture, tools });
  exitWithCleanup(code);
}

/** Flags of `ndx migrate` that take a value; `--out p` is rewritten to `--out=p` so `p` is not read as the project dir. */
const MIGRATE_VALUE_FLAGS = new Set(["--out", "--summary", "--cut-at", "--model", "--migration"]);

/**
 * `ndx migrate --plan` — plan the schema migration and write it out for review.
 *
 * Delegates to `rex migrate-plan`, which does the whole job: it reads the PRD,
 * classifies it into the v2 layers, and writes the JSON plan plus a Markdown
 * summary. Nothing is written to the PRD.
 *
 * `ndx migrate --apply [--plan=<path>] [--dry-run]` — delegates to
 * `rex migrate-apply`, which writes the v2 tree from the reviewed plan and
 * removes the v1 tree (with `--dry-run`, rehearses and writes nothing). With
 * `--apply`, `--plan` names the plan file, so `--plan p` is rewritten to
 * `--plan=p`; a bare `--plan` without `--apply` still plans.
 *
 * `ndx migrate [dir]` with neither runs the whole chain (`migrate-chain.js`):
 * layout, then the flat-file conversion, then plan and apply, each only when
 * the project still needs it.
 *
 * `--out` and `--plan` default here rather than in rex, to the same path: an
 * orchestrator command an operator types by hand should produce a file and
 * find it again, while the tool CLI stays explicit about where it writes.
 */
async function handleMigrate(rest) {
  if (process.env.NDX_AGENT_RUN) {
    console.error("Error: ndx migrate refuses inside an agent run (NDX_AGENT_RUN is set).");
    console.error("Hint: An operator runs the migration from their own shell.");
    exitWithCleanup(1);
  }
  const apply = rest.includes("--apply");
  const valueFlags = apply ? new Set([...MIGRATE_VALUE_FLAGS, "--plan"]) : MIGRATE_VALUE_FLAGS;
  const args = [];
  for (let i = 0; i < rest.length; i++) {
    const next = rest[i + 1];
    if (valueFlags.has(rest[i]) && next !== undefined && !next.startsWith("-")) {
      args.push(`${rest[i]}=${next}`);
      i++;
    } else {
      args.push(rest[i]);
    }
  }
  const dir = resolveDir(args);
  const flags = extractFlags(args);
  requireInit(dir, ["rex"]);
  // rex resolves --out and --summary against the cwd, while the summary
  // resolves declared paths against the project dir, so hand it absolute ones:
  // from another directory it would otherwise report the plan as not written.
  const absolutePathFlag = (f) => {
    const m = /^(--out|--summary)=(.+)$/.exec(f);
    return m ? `${m[1]}=${resolve(m[2])}` : f;
  };
  // From `args`, not the forwarded flags: --yes, stripped for the child, is
  // what tells the banner to stay quiet.
  const preflightArgs = [
    ...args.map(absolutePathFlag),
    ...(flags.some((f) => f.startsWith("--out=")) ? [] : [`--out=${resolve(DEFAULT_MIGRATION_PLAN_OUT)}`]),
  ];
  if (!apply && !flags.includes("--plan")) {
    const migrateLayout = (root, layoutFlags) => runMigrateLayout(root, layoutFlags, { runCapture, tools });
    // Banner flags mirror what the chain will run: a dry run is rules-only
    // unless --with-models, so the banner must not announce model calls it skips.
    const bannerArgs = [...preflightArgs];
    if (flags.includes("--dry-run") && !flags.includes("--with-models") && !flags.includes("--rules-only")) {
      bannerArgs.push("--rules-only");
    }
    let code = 0;
    await withPreflight("migrate", bannerArgs, dir, async () => {
      code = await runMigrateChain(dir, forwardableFlags(flags), { run, tools, migrateLayout });
    });
    exitWithCleanup(code);
    return;
  }
  if (apply) {
    const forwarded = flags.filter((f) => f !== "--apply" && f !== "--plan");
    if (!forwarded.some((f) => f.startsWith("--plan="))) forwarded.push(`--plan=${DEFAULT_MIGRATION_PLAN_OUT}`);
    await runOrDie(tools.rex, ["migrate-apply", ...forwarded, dir]);
    exitWithCleanup(0);
  }
  const forwarded = forwardableFlags(flags).filter((f) => f !== "--plan");
  if (!forwarded.some((f) => f === "--out" || f.startsWith("--out="))) {
    forwarded.push(`--out=${DEFAULT_MIGRATION_PLAN_OUT}`);
  }
  await withPreflight("migrate", preflightArgs, dir, () =>
    runOrDie(tools.rex, ["migrate-plan", ...forwarded, dir]),
  );
  exitWithCleanup(0);
}

// ── Preflight banner and run summary ─────────────────────────────────────────

/**
 * How long the banner pauses before the command starts, so a reader who did
 * not mean to spend money has time to Ctrl-C. Overridable — an operator who
 * finds it slow should be able to shorten it without giving up the banner.
 */
const PREFLIGHT_PAUSE_MS = (() => {
  const raw = Number(process.env["NDX_PREFLIGHT_PAUSE_MS"]);
  return Number.isFinite(raw) && raw >= 0 ? raw : 1500;
})();

/** The CLI's colour functions, in the shape the formatters expect. */
const BANNER_STYLE = { bold, dim, cyan, yellow, green };

/**
 * Orchestrator-only flags, stripped before the argv is forwarded to a child.
 * `--yes` answers the banner's pause, which happens here; no spawned CLI
 * declares it, and forwarding a flag nobody reads is how an unrecognized-flag
 * error gets invented later.
 */
const ORCHESTRATOR_ONLY_FLAGS = new Set(["--yes", "-y"]);

/** `flags` minus the ones only this process acts on. */
function forwardableFlags(flags) {
  return flags.filter((f) => !ORCHESTRATOR_ONLY_FLAGS.has(f));
}

/** Layout token → project-relative path, for expanding effects declarations. */
function effectsLayoutPaths(dir) {
  const layout = resolveLayout(resolve(dir));
  const paths = Object.fromEntries(
    Object.entries(LAYOUT_TOKENS).map(([token, field]) => [token, relativeToRoot(layout, layout[field])]),
  );
  return { ...paths, ...prdTokenPaths(paths.rex, hasV2Tree(resolve(dir))) };
}

/**
 * Run `command`'s work with its declared effects shown first and its actual
 * result shown after.
 *
 * Both go to **stderr**: stdout belongs to whatever the command produces, and
 * `--format=json` output must stay byte-identical whether or not the banner
 * appeared. (It is also suppressed under `--format=json`, so that holds twice
 * over — see `shouldShowPreflight`.)
 *
 * Every registry command has a declaration, but only the handlers that call
 * this pause for one; a name with no declaration gets neither, silently.
 */
async function withPreflight(command, rest, dir, work) {
  const flags = extractFlags(rest);
  const declared = resolveCommandEffects(command, flags);
  if (!declared) {
    await work();
    return;
  }
  // The banner names, and the summary checks, this project's real paths.
  const effects = localizeEffects(declared, effectsLayoutPaths(dir));

  const showing = shouldShowPreflight(flags, { isTTY: process.stdout.isTTY, env: process.env });
  if (showing) {
    process.stderr.write(formatPreflightBanner(effects, BANNER_STYLE).join("\n") + "\n");
    if (PREFLIGHT_PAUSE_MS > 0) {
      await new Promise((r) => setTimeout(r, PREFLIGHT_PAUSE_MS));
    }
  }

  const startedAt = Date.now();
  await work();

  // Same gate as the banner: a run that was not worth announcing is not worth
  // summarising either, and a machine reader wants neither.
  if (showing) {
    const summary = collectRunSummary(dir, effects, startedAt);
    process.stderr.write(formatRunSummary(summary, BANNER_STYLE).join("\n") + "\n");
  }
}

/**
 * `ndx analyze` needs no `ndx init`: it creates its output folder where init
 * would put it and writes nothing else. In a repository that is only analysed,
 * vendor-CLI invocations are logged inside that folder's machine-local cache
 * instead of `claude_commands.log` at the root (an operator's own
 * `NDX_CLI_LOG_PATH` still wins).
 */
async function handleAnalyze(rest) {
  const dir = resolveDir(rest);
  const absDir = resolve(dir);
  if (!statSync(absDir, { throwIfNoEntry: false })?.isDirectory()) {
    console.error(`Error: ${dir} is not a directory`);
    exitWithCleanup(1);
  }
  const layout = chooseNewStateLayout(absDir);
  const cacheDir = join(layout.sourcevisionDir, ".cache");
  mkdirSync(cacheDir, { recursive: true });
  const extraEnv = isAnalyzeOnlyProject(absDir) && !process.env.NDX_CLI_LOG_PATH
    ? { NDX_CLI_LOG_PATH: join(cacheDir, CLI_LOG_FILENAME) }
    : undefined;

  const flags = forwardableFlags(extractFlags(rest));
  await withPreflight("analyze", rest, dir, () =>
    runOrDie(tools.sourcevision, ["analyze", ...flags, dir], extraEnv),
  );
  exitWithCleanup(0);
}

async function handleRecommend(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex", "sourcevision"]);
  const flags = forwardableFlags(extractFlags(rest));
  await withPreflight("recommend", rest, dir, () =>
    runOrDie(tools.rex, ["recommend", ...flags, dir]),
  );
  exitWithCleanup(0);
}

async function handleAdd(rest) {
  // Unlike other commands, add's positional args are descriptions, not dirs.
  // Rex's dispatchAdd handles dir resolution internally (resolveSmartAddArgs
  // checks whether the last positional is an existing directory).
  requireInit(process.cwd(), ["rex"]);
  await runOrDie(tools.rex, ["add", ...rest]);
  exitWithCleanup(0);
}

async function handlePlan(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = forwardableFlags(extractFlags(rest));
  const hasFile = flags.some((f) => f.startsWith("--file=") || f === "--file");

  await withPreflight("plan", rest, dir, async () => {
    // Skip sourcevision when importing from a specific file
    if (!hasFile) {
      // --wait: rex analyze reads zone names and insights, so background
      // narration must land first or proposals are built from placeholders.
      await runOrDie(tools.sourcevision, [
        "analyze",
        "--wait",
        ...flags.filter((f) => f === "--quiet" || f === "-q"),
        ...(flags.includes("--no-llm") ? ["--fast"] : []),
        dir,
      ]);
    }

    await runOrDie(tools.rex, ["analyze", ...flags, dir]);
  });
  exitWithCleanup(0);
}

/**
 * Run the work behind one refresh step. Resolves to its exit code (0 for the
 * in-process artifact step), or null for a step kind this runner does not know.
 */
async function runRefreshStepWork(step, plan, dir) {
  switch (step.kind) {
    case "sourcevision-analyze":
      return run(tools.sourcevision, ["analyze", ...plan.analyzeFlags, dir]);
    case "sourcevision-pr-markdown":
      return run(tools.sourcevision, ["pr-markdown", ...plan.quietFlags, dir]);
    case "sourcevision-dashboard-artifacts":
      refreshSourcevisionDashboardArtifacts(dir);
      return 0;
    case "web-build":
      return run(resolvePackageFile("packages/web", "build.js"), []);
    default:
      return null;
  }
}

/** Execute one refresh pipeline step; returns true on success, false on failure. */
async function runRefreshStep(step, plan, dir, stepStatuses) {
  const code = await runRefreshStepWork(step, plan, dir);
  if (code === null) return true;
  if (code !== 0) {
    const detail = `exit code ${code}`;
    printRefreshStepTransition(step.kind, "failed", detail);
    stepStatuses.push({ kind: step.kind, status: "failed", detail });
    return false;
  }
  printRefreshStepTransition(step.kind, "succeeded");
  stepStatuses.push({ kind: step.kind, status: "succeeded" });
  return true;
}

async function handleRefresh(rest) {
  const dir = resolveDir(rest);
  const absDir = resolve(dir);
  const flags = extractFlags(rest);

  // Plan first so flag errors surface before any process is touched.
  let plan;
  try {
    plan = buildRefreshPlan(flags);
  } catch (err) {
    if (err instanceof RefreshPlanError) {
      console.error(`Error: ${err.message}`);
      if (err.suggestion) console.error(`Hint: ${err.suggestion}`);
      exitWithCleanup(1);
    }
    throw err;
  }

  // Pre-refresh: detect and stop any conflicting dashboard process so the
  // refresh does not race against a running server rebuilding its own assets.
  // Skipped for --live-server: the refresh was triggered BY the running
  // dashboard, and the plan is guaranteed not to contain a web-build step.
  if (!plan.liveServer) {
    const conflict = await detectAndCleanConflictingDashboard(absDir);
    if (conflict.status === "stopped") {
      console.log(
        `Pre-refresh: detected running dashboard (PID ${conflict.pid}, port ${conflict.port}); stopped.`,
      );
    } else if (conflict.status === "hub") {
      console.log(
        `Pre-refresh: this directory is served through the n-dx hub (project "${conflict.projectId}", port ${conflict.port}); leaving it running.`,
      );
    } else if (conflict.status === "stop-failed") {
      console.error(
        `Error: Dashboard server (PID ${conflict.pid}) is running and could not be stopped automatically.`,
      );
      console.error(`Stop it manually: ndx start stop "${absDir}"`);
      exitWithCleanup(1);
    }
  }

  if (plan.needsSourcevisionDir) {
    requireInit(dir, ["sourcevision"]);
  }

  const rfTag = cyan("[refresh]");
  const stepCount = plan.steps.length;
  console.log(`${rfTag} starting — ${bold(String(stepCount))} step${stepCount === 1 ? "" : "s"} planned`);

  // Snapshot current sourcevision state for potential rollback on failure.
  const snapshot = await snapshotRefreshState(dir, plan);
  if (snapshot.fileCount > 0) {
    console.log(
      `${rfTag} state snapshot captured (${snapshot.fileCount} file${snapshot.fileCount === 1 ? "" : "s"})`,
    );
  }

  /** Restore snapshotted files and report the outcome to stdout/stderr. */
  async function performRollback() {
    if (snapshot.fileCount === 0) return;
    console.log(
      `${rfTag} ${yellow("rollback")} — restoring pre-refresh state (${snapshot.fileCount} file${snapshot.fileCount === 1 ? "" : "s"})`,
    );
    const result = await rollbackRefreshState(snapshot);
    if (result.restored > 0) {
      console.log(
        `${rfTag} rollback complete — ${green(`${result.restored} file${result.restored === 1 ? "" : "s"} restored`)}`,
      );
    }
    if (result.failed > 0) {
      console.error(
        `${rfTag} ${red(`rollback partial — ${result.failed} file${result.failed === 1 ? "" : "s"} could not be restored`)}`,
      );
      for (const err of result.errors) {
        console.error(`  ${err}`);
      }
    }
  }

  const stepStatuses = [];
  for (const note of plan.notes) {
    console.log(note);
  }
  for (const skippedStep of plan.skippedSteps ?? []) {
    printRefreshStepTransition(skippedStep.kind, "skipped", skippedStep.reason);
    stepStatuses.push({ kind: skippedStep.kind, status: "skipped", detail: skippedStep.reason });
  }

  for (const step of plan.steps) {
    printRefreshStepTransition(step.kind, "started");
    try {
      const succeeded = await runRefreshStep(step, plan, dir, stepStatuses);
      if (!succeeded) {
        await performRollback();
        printRefreshStepSummary(stepStatuses);
        exitWithCleanup(1);
      }
    } catch (err) {
      if (err instanceof ExitRequest) throw err;
      const detail = err instanceof Error ? err.message : String(err);
      printRefreshStepTransition(step.kind, "failed", detail);
      stepStatuses.push({ kind: step.kind, status: "failed", detail });
      await performRollback();
      printRefreshStepSummary(stepStatuses);
      exitWithCleanup(1);
    }
  }

  // Validate all step outputs before marking the operation complete.
  console.log(`${rfTag} validating — confirming all outputs are present`);
  const validation = validateRefreshCompletion(dir, plan);
  if (!validation.valid) {
    console.error(`${rfTag} ${red("validation failed")} — outputs incomplete or invalid:`);
    for (const issue of validation.issues) {
      console.error(`  ${issue}`);
    }
    await performRollback();
    printRefreshStepSummary(stepStatuses);
    exitWithCleanup(1);
  }

  printRefreshStepSummary(stepStatuses);
  console.log(`${rfTag} ${green("completed")} — all outputs validated`);
  const reload = await signalLiveReload(dir);
  console.log(reload.message);
  exitWithCleanup(0);
}

/**
 * Count uncommitted files in a git working tree.
 * Returns 0 when the directory isn't a git repo or git is unavailable.
 */
function countUncommittedFiles(dir) {
  try {
    const out = execFileSync("git", ["status", "--porcelain"], {
      cwd: dir,
      encoding: "utf-8",
      stdio: "pipe",
      timeout: 15_000,
    });
    return out.split("\n").filter(Boolean).length;
  } catch {
    return 0;
  }
}

/** Revert all uncommitted changes: `git reset HEAD . && git checkout -- . && git clean -fd`. */
function revertUncommittedChanges(dir) {
  execFileSync("git", ["reset", "HEAD", "--", "."], { cwd: dir, stdio: "pipe", timeout: 15_000 });
  execFileSync("git", ["checkout", "--", "."], { cwd: dir, stdio: "pipe", timeout: 15_000 });
  execFileSync("git", ["clean", "-fd"], { cwd: dir, stdio: "pipe", timeout: 15_000 });
}

/**
 * Install a two-stage Ctrl+C handler for long-running work commands.
 * - First SIGINT: stops hench, prompts the user to revert uncommitted changes, then exits.
 * - Second SIGINT (during prompt): force-exits immediately, leaving changes on disk.
 *
 * Not with `--keep-unsaved`: nothing is asked or reverted then, which would take
 * the person's own unsaved files with it, and hench cleans up before it ends
 * (`keep-unsaved-stop.js`).
 *
 * @param {string} dir Project directory used for the git revert.
 * @returns {() => void} Dispose function to remove both stages.
 */
function installWorkInterruptHandler(dir) {
  let handledFirst = false;

  const forceExit = () => {
    process.stderr.write("\n\nForce canceling — exiting without revert.\n");
    try { childTracker.cleanup(); } catch { /* ignore */ }
    process.exit(130);
  };

  const firstStage = () => {
    if (handledFirst) return;
    handledFirst = true;

    // Take over from the global handler so it doesn't race us to exit.
    signalHandlers.dispose();
    process.removeListener("SIGINT", firstStage);
    process.on("SIGINT", forceExit);

    void (async () => {
      process.stderr.write("\n\n⚠ Interrupt received. Stopping hench...\n");
      try { await childTracker.cleanup(); } catch { /* ignore */ }

      const count = countUncommittedFiles(dir);
      let shouldRevert = false;

      if (count === 0) {
        process.stderr.write("No uncommitted changes to revert.\n");
      } else if (!process.stdin.isTTY) {
        process.stderr.write(`${count} uncommitted file(s) left behind (non-interactive — skipping revert prompt).\n`);
      } else {
        const rl = createInterface({ input: process.stdin, output: process.stderr });
        try {
          const answer = await rl.question(`\nRevert ${count} uncommitted file(s)? [y/N] `);
          shouldRevert = /^y(es)?$/i.test(answer.trim());
        } catch {
          shouldRevert = false;
        } finally {
          rl.close();
        }
      }

      if (shouldRevert) {
        try {
          revertUncommittedChanges(dir);
          process.stderr.write(`✓ Reverted ${count} uncommitted file(s).\n`);
        } catch (err) {
          process.stderr.write(`⚠ Revert failed: ${err.message}\n`);
        }
      } else if (count > 0) {
        process.stderr.write("Changes preserved.\n");
      }

      process.exit(130);
    })();
  };

  process.prependListener("SIGINT", firstStage);

  return () => {
    process.removeListener("SIGINT", firstStage);
    process.removeListener("SIGINT", forceExit);
  };
}

async function handleWork(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex", "hench"]);
  const flags = extractFlags(rest);

  // --resolve: hench prints one JSON object describing the run and runs
  // nothing. stdout must carry only that object, and an unset vendor is one of
  // the refusals it reports — so no identity line, no vendor gate, and no
  // Ctrl+C revert handler (there is no work to revert).
  // `--resolve=false` is "no flag", matching hench; any other value resolves,
  // so a value can never fall through to a real run.
  if (flags.some((f) => f === "--resolve" || (f.startsWith("--resolve=") && f !== "--resolve=false"))) {
    if (!flags.some((f) => f.startsWith("--task="))) {
      console.error("Error: --resolve requires --task=<id>.");
      console.error("Hint: ndx work --task=<id> --resolve .");
      exitWithCleanup(1);
    }
    await runAgentOrDie(["run", ...flags, dir]);
    exitWithCleanup(0);
  }

  // --plan-queue: hench prints the advisory lane plan and starts nothing, so
  // like --resolve it needs no identity line, vendor or interrupt handler.
  if (flags.some((f) => f === "--plan-queue" || (f.startsWith("--plan-queue=") && f !== "--plan-queue=false"))) {
    await runAgentOrDie(["run", ...flags, dir]);
    exitWithCleanup(0);
  }

  // Which n-dx is about to run, against which checkout. A run is the most
  // expensive thing this CLI starts and the hardest to attribute afterwards:
  // the run record says what happened but not which install produced it, and
  // a dashboard, a terminal and a worktree can each be a different one. One
  // line, before anything else, so the dashboard's live status hint (which is
  // the last line of the child's stdout) shows it once at the start.
  if (shouldPrintWorkIdentity(rest)) {
    printWorkIdentity(dir);
  }

  // Require explicit vendor selection for n-dx orchestration.
  // This avoids implicit use of whichever local CLI session happens to be active.
  const isDryRun = flags.includes("--dry-run");
  if (!isDryRun) {
    const vendor = readLLMVendor(dir);
    if (!vendor) {
      console.error("Error: No LLM vendor configured for this project.");
      console.error("Hint: Run 'ndx config llm.vendor claude', 'ndx config llm.vendor codex', 'ndx config llm.vendor google', or 'ndx config llm.vendor local' to configure a vendor.");
      exitWithCleanup(1);
    }
  }

  const args = ["run", ...flags, dir];
  const disposeInterrupt = isDryRun || keepsUnsaved(args) ? () => {} : installWorkInterruptHandler(dir);
  try {
    await runAgentOrDie(args);
  } finally {
    disposeInterrupt();
  }
  exitWithCleanup(0);
}

/**
 * Print the `ndx work` identity line. Best-effort throughout — a run must not
 * fail because its own banner could not be assembled.
 *
 * The git identity is read from the PROJECT directory, not the install: the
 * branch worth naming is the one the work lands on, which is a different
 * checkout whenever n-dx is run against another repository.
 *
 * @param {string} dir  Resolved project directory.
 */
function printWorkIdentity(dir) {
  try {
    const { version } = JSON.parse(readFileSync(join(__dir, "package.json"), "utf-8"));
    console.log(formatWorkIdentityLine({
      version,
      // From import.meta.url, not NDX_CLI_PATH: that variable is exported for
      // children and could have been inherited from an unrelated parent —
      // the same reasoning as `ndx which`.
      cliPath: fileURLToPath(import.meta.url),
      projectDir: dir,
      git: readGitIdentity(dir),
    }));
  } catch {
    // No identity line rather than a failed run.
  }
}

/**
 * The `jev:` line of `ndx status`: whether TypeSafe's key resolves and from
 * where (env, file or helper), never the value. Asks llm-client's credential
 * CLI, which owns the store; a helper is reported, not run. A store that was
 * not read (refused for its mode, invalid, unknown version) is named with its
 * fix, not reported as a missing key. A helper entry is `unverified`, not
 * `available`: only running it shows whether it resolves.
 *
 * @returns {string}
 */
function formatJevLine() {
  try {
    const script = _require.resolve("@n-dx/llm-client/dist/cli/credentials.js");
    const out = execFileSyncCli(process.execPath, [script, "status", "--json"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const typesafe = JSON.parse(out).find((s) => s.name === "typesafe");
    if (typesafe?.helperResult === "not-run") {
      return "jev: unverified (helper, not run; ndx config credentials --check runs it)";
    }
    if (typesafe?.source) return `jev: available (${typesafe.source})`;
    if (typesafe?.storeProblem) return `jev: unavailable (${typesafe.storeProblem})`;
    return "jev: unavailable (store a key: ndx config credentials.typesafe)";
  } catch {
    return "jev: unknown (could not read the credential store; ndx config credentials)";
  }
}

async function handleStatus(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["status", ...flags, dir]);
  if (!flags.some((f) => f.startsWith("--format="))) {
    console.log(`\n${formatJevLine()}`);
    const narration = formatNarrationStatus(readNarrationState(dir));
    if (narration) console.log(`\n${narration}`);
  }
  exitWithCleanup(0);
}

async function handleUsage(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["usage", ...flags, dir]);
  exitWithCleanup(0);
}

/**
 * `ndx claim` — see and free cross-worktree task claims.
 *
 * Forwarded verbatim, but the init check must look at the directory rex will
 * act on, not process.cwd() — `ndx claim list <dir>` run from outside the
 * project used to fail the check even though rex resolves the argument
 * itself. Where the optional [dir] sits depends on the subcommand, so this
 * mirrors the slicing rex's own dispatch does (packages/rex/src/cli/index.ts,
 * case "claim"): `claim list [dir]` and `claim release --all [dir]` put it
 * second, `claim release <taskId> [dir]` third.
 */
async function handleClaim(rest) {
  const positionals = rest.filter((a) => !a.startsWith("-"));
  // Rex's flag parser reads bare `--all` and `--all=true` as the same flag —
  // recognize both spellings here, or the [dir] slicing disagrees with the
  // slicing rex itself will do and the init check validates the wrong
  // directory.
  const releaseAll = rest.some((a) => a === "--all" || a === "--all=true");
  const dirArgs =
    positionals[0] === "release" && !releaseAll
      ? positionals.slice(2)
      : positionals.slice(1);
  requireInit(resolveDir(dirArgs), ["rex"]);
  await runOrDie(tools.rex, ["claim", ...rest]);
  exitWithCleanup(0);
}

async function handleCI(rest) {
  const dir = resolveDir(rest);
  const flags = extractFlags(rest);
  const isJSON = flags.some((f) => f === "--format=json");

  // For JSON mode, let runCI handle missing dirs so it can produce structured output.
  // For text mode, use the standard requireInit guard.
  if (!isJSON) {
    requireInit(dir, ["rex", "sourcevision"]);
  }

  try {
    const ok = await runCI(dir, flags, { run, tools, spawnTracked });
    exitWithCleanup(ok ? 0 : 1);
  } catch (err) {
    if (err instanceof ExitRequest) throw err;
    console.error(formatError(err));
    exitWithCleanup(1);
  }
}

async function handleDev(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["sourcevision"]);
  const flags = extractFlags(rest);
  const code = await run(resolvePackageFile("packages/web", "dev.js"), [...flags, dir]);
  exitWithCleanup(code);
}

/**
 * `ndx mcp <server> [dir]` — the MCP entry an editor launches.
 *
 * Deliberately not a tool delegation: the shim decides per launch whether to
 * bridge to a running hub (so the tool call lands in the worktree the editor
 * is open on) or to serve MCP in this process exactly as `ndx rex mcp .`
 * always has. See mcp-shim.js.
 */
async function handleMcpShim(rest) {
  const [server] = rest.filter((arg) => !arg.startsWith("-"));
  if (!server) {
    console.error("Usage: ndx mcp <server> [dir]");
    console.error("Servers: rex, sourcevision");
    exitWithCleanup(1);
    return;
  }
  const dir = resolveDir(rest.filter((arg) => arg !== server));
  try {
    exitWithCleanup(await runMcpShim(server, dir, { tools }));
  } catch (err) {
    if (err instanceof ExitRequest) throw err;
    console.error(formatError(err));
    exitWithCleanup(1);
  }
}

async function handleHub(rest) {
  try {
    // `tools` and `__dir`: `ndx hub start` spawns the hub from this install's web entry.
    exitWithCleanup(await runHub(rest, { tools, __dir }));
  } catch (err) {
    if (err instanceof ExitRequest) throw err;
    console.error(formatError(err));
    exitWithCleanup(1);
  }
}

/** Every built-in name, so no extension can be listed or run under one. */
function builtinCommandNames() {
  return [...COMMAND_DISPATCH.keys(), ...Object.keys(tools)];
}

async function handleExtensions(rest) {
  if (rest[0] === "sidecar") {
    await handleExtensionSidecar(rest.slice(1));
    return;
  }
  try {
    exitWithCleanup(await runExtensions(rest, { builtinCommands: builtinCommandNames() }));
  } catch (err) {
    if (err instanceof ExitRequest) throw err;
    console.error(formatError(err));
    exitWithCleanup(1);
  }
}

/**
 * `ndx extensions sidecar <name> [--json]` — the hub's launch plan for the
 * sidecar mounted at `/x/<name>/`: the bin, the contract environment, the
 * health path, the idle limit and the log file. The hub spawns the bin itself
 * (packages/web/src/hub/sidecars.ts); asking here keeps discovery, approval,
 * the config check and the environment in one place, the same one
 * `ndx <name>` uses. `ndx graview serve` asks the same question for the
 * product face, and runs the plan in the foreground. Nothing is run here. A
 * refusal exits 2, and with `--json` also prints `{ error, reason }` (plus the
 * extension's `state` when it was refused) so the caller can answer in the
 * same words.
 */
async function handleExtensionSidecar(args) {
  const json = args.includes("--json");
  const name = args.find((a) => !a.startsWith("-"));
  const refuse = (reason, message, extra = [], state = undefined) => {
    if (json) console.log(JSON.stringify({ error: [message, ...extra].join("\n"), reason, ...(state ? { state } : {}) }));
    console.error(message);
    for (const line of extra) console.error(line);
    exitWithCleanup(EXTENSION_REFUSED_EXIT_CODE);
  };
  if (!name) {
    refuse("usage", "Error: 'ndx extensions sidecar' needs an extension name.");
    return;
  }
  const { version } = JSON.parse(readFileSync(join(__dir, "package.json"), "utf-8"));
  const resolution = resolveExtensionSidecar(name, { builtinCommands: builtinCommandNames(), ndxVersion: version });
  if (resolution.kind !== "run") {
    refuse(resolution.kind, resolution.message, [], resolution.kind === "refused" ? resolution.state : undefined);
    return;
  }

  // A sidecar serves no single project, so it gets the user's section alone.
  const config = await loadExtensionConfig({ home: resolution.home, name });
  const violations = configCheckerFor(resolution.ext).check(config);
  if (violations.length > 0) {
    refuse("config", `Error: the sidecar of '${name}' has a config section extensions.${name} that does not match its configSchema:`, [
      ...violations.map((v) => `  ${v.message}`),
      `  fix: ndx config extensions.${name}.<key> <value>`,
    ]);
    return;
  }
  let env;
  let logFile;
  try {
    env = extensionEnvironment({ name, home: resolution.home, ndxVersion: version, config, sidecar: true });
    const logDir = join(extensionStateDir(resolution.home, name), SIDECAR_LOG_DIRNAME);
    mkdirSync(logDir, { recursive: true });
    logFile = join(logDir, SIDECAR_LOG_FILENAME);
  } catch (err) {
    refuse("state", `Error: the sidecar of '${name}' could not prepare its state folder under ${resolution.home} (${err.code ?? err.message}) — fix: make the n-dx home writable, or set NDX_HOME`);
    return;
  }

  const plan = {
    name,
    dir: resolution.ext.dir,
    execPath: process.execPath,
    bin: resolution.bin,
    cwd: env.NDX_EXTENSION_STATE_DIR,
    env,
    health: resolution.health,
    idleStopMinutes: resolution.idleStopMinutes,
    logFile,
  };
  if (json) {
    console.log(JSON.stringify(plan));
  } else {
    console.log(`sidecar  ${plan.bin}`);
    console.log(`health   ${plan.health}`);
    console.log(`idle     ${plan.idleStopMinutes} min`);
    console.log(`log      ${plan.logFile}`);
  }
  exitWithCleanup(0);
}

async function handleStart(rest, commandName = "start") {
  const dir = resolveDir(rest);
  try {
    const code = await runWeb(dir, rest, {
      exit: exitWithCleanup,
      flushExit: flushAndExit,
      run,
      tools,
      __dir: MONOREPO_ROOT,
      commandName,
    });
    exitWithCleanup(code);
  } catch (err) {
    if (err instanceof ExitRequest) throw err;
    console.error(formatError(err));
    exitWithCleanup(1);
  }
}

/**
 * Spawn a tool and capture its stdout (instead of inheriting it).
 * Returns { code, stdout }.
 */
function runCapture(script, args) {
  return new Promise((res) => {
    const child = spawnTracked(process.execPath, [resolve(MONOREPO_ROOT, script), ...args], {
      stdio: ["inherit", "pipe", "inherit"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.on("close", (code) => res({ code: code ?? 1, stdout }));
  });
}

/**
 * Count PRD items in the folder tree by walking `.rex/prd_tree/` and tallying
 * directories that contain an `index.md`. Used by self-heal to report how many
 * items step 3 (`rex recommend --accept`) wrote to the PRD.
 */
function countPrdTreeItems(dir) {
  try {
    const treeDir = resolve(resolveLayout(dir).rexDir, "prd_tree");
    if (!existsSync(treeDir)) return 0;
    let count = 0;
    const walk = (d) => {
      for (const entry of readdirSync(d, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const subdir = resolve(d, entry.name);
        if (existsSync(resolve(subdir, "index.md"))) count++;
        walk(subdir);
      }
    };
    walk(treeDir);
    return count;
  } catch {
    return null;
  }
}

/**
 * Read file-level code health metrics for self-heal regression detection.
 * These are zone-independent signals that don't fluctuate with zone reassignment.
 */
function readCodeHealthMetrics(dir) {
  try {
    const svDir = resolveLayout(dir).sourcevisionDir;
    let circularDeps = 0;
    let codeFindingCount = 0;
    let unusedExports = 0;

    // Circular dependency count from imports.json
    try {
      const importsData = JSON.parse(readFileSync(resolve(svDir, "imports.json"), "utf-8"));
      circularDeps = importsData.summary?.circularCount ?? 0;
    } catch { /* imports.json may not exist */ }

    // Code-category finding count from zones.json
    try {
      const zonesData = JSON.parse(readFileSync(resolve(svDir, "zones.json"), "utf-8"));
      const findings = zonesData.findings ?? [];
      codeFindingCount = findings.filter(
        (f) => f.category === "code" && (f.severity === "warning" || f.severity === "critical")
      ).length;
    } catch { /* zones.json may not exist */ }

    // Unused export count from callgraph.json
    try {
      const callgraphData = JSON.parse(readFileSync(resolve(svDir, "callgraph.json"), "utf-8"));
      unusedExports = callgraphData.summary?.unusedExportCount ?? 0;
    } catch { /* callgraph.json may not exist */ }

    return { circularDeps, codeFindingCount, unusedExports };
  } catch {
    return null;
  }
}

/**
 * Read zone metrics for informational logging (not used as termination signals).
 */
function readZoneMetrics(dir) {
  try {
    const zonesPath = resolve(resolveLayout(dir).sourcevisionDir, "zones.json");
    const data = JSON.parse(readFileSync(zonesPath, "utf-8"));
    const zones = data.zones ?? [];
    if (zones.length === 0) return null;

    let totalFiles = 0;
    let weightedCohesion = 0;
    for (const z of zones) {
      const fileCount = z.files?.length ?? 0;
      totalFiles += fileCount;
      weightedCohesion += (z.cohesion ?? 0) * fileCount;
    }

    return {
      weightedCohesion: totalFiles > 0 ? Math.round((weightedCohesion / totalFiles) * 1000) / 1000 : 0,
      zoneCount: zones.length,
    };
  } catch {
    return null;
  }
}

/**
 * Self-heal's regression guard: print how code health moved since the previous
 * iteration. Returns true, after printing why, when it got worse and self-heal
 * must stop. Zone metrics are printed for information only.
 */
function reportSelfHealRegression(dir, shTag, iteration, baselineHealth, currentHealth) {
  const circularDelta = currentHealth.circularDeps - baselineHealth.circularDeps;
  const totalBefore = baselineHealth.circularDeps + baselineHealth.codeFindingCount + baselineHealth.unusedExports;
  const totalAfter = currentHealth.circularDeps + currentHealth.codeFindingCount + currentHealth.unusedExports;

  if (circularDelta > 0) {
    console.log(`\n${shTag} ${red(`REGRESSION DETECTED after iteration ${iteration}:`)}`);
    console.log(`  circular deps: ${baselineHealth.circularDeps} → ${currentHealth.circularDeps} (+${circularDelta})`);
    console.log(`  code findings: ${baselineHealth.codeFindingCount} → ${currentHealth.codeFindingCount}`);
    console.log(`  ${red("Aborting self-heal — new circular dependencies introduced.")}`);
    return true;
  }

  if (totalAfter > totalBefore) {
    console.log(`\n${shTag} ${red(`REGRESSION DETECTED after iteration ${iteration}:`)}`);
    console.log(`  code health issues: ${totalBefore} → ${totalAfter} (+${totalAfter - totalBefore})`);
    console.log(`    circular deps:  ${baselineHealth.circularDeps} → ${currentHealth.circularDeps}`);
    console.log(`    code findings:  ${baselineHealth.codeFindingCount} → ${currentHealth.codeFindingCount}`);
    console.log(`    unused exports: ${baselineHealth.unusedExports} → ${currentHealth.unusedExports}`);
    console.log(`  ${red("Aborting self-heal — code health degraded instead of improving.")}`);
    return true;
  }

  // Log zone metrics for information (not used as termination signals)
  const zoneInfo = readZoneMetrics(dir);
  const zoneStr = zoneInfo ? `, zones: ${zoneInfo.zoneCount} (cohesion ${zoneInfo.weightedCohesion})` : "";
  console.log(`${shTag} code health: ${totalBefore} → ${totalAfter} issues (circular: ${currentHealth.circularDeps}, findings: ${currentHealth.codeFindingCount}, unused: ${currentHealth.unusedExports})${zoneStr}`);
  return false;
}

async function handleSelfHeal(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex", "hench", "sourcevision"]);

  // --capture-only: run analyze + recommend + persist to PRD, then exit without
  // invoking hench. Useful as a pure PRD-population / audit step.
  const captureOnly = rest.includes("--capture-only");

  const vendor = readLLMVendor(dir);
  if (!vendor && !captureOnly) {
    console.error("Error: No LLM vendor configured for this project.");
    console.error("Hint: Run 'ndx config llm.vendor claude', 'ndx config llm.vendor codex', or 'ndx config llm.vendor local' to configure a vendor.");
    exitWithCleanup(1);
  }

  // Parse iteration count from positional args (e.g. `ndx self-heal 3 .` or `ndx self-heal . 3`)
  // Capture-only mode is a single-pass capture; N is ignored.
  const positionals = rest.filter((a) => !a.startsWith("-"));
  const iterCount = captureOnly
    ? 1
    : positionals.reduce((found, arg) => {
        const n = parseInt(arg, 10);
        return !isNaN(n) && n > 0 ? n : found;
      }, 1);

  // --include-structural opts in to structural findings; excluded by default
  const includeStructural = rest.includes("--include-structural");
  const structuralFlag = includeStructural ? [] : ["--exclude-structural"];

  // --yes suppresses interactive prompts (commit confirmation, rollback) inside the hench loop
  const yes = rest.includes("--yes");
  const yesFlag = yes ? ["--yes"] : [];
  // Forward model-selection flags into the inner `hench run` so `ndx self-heal --model=opus`
  // (or --claude-model/--codex-model) actually changes which model the agent uses.
  const modelFlags = extractModelFlags(rest);
  // Forward --verbose/--debug into every sub-step so `ndx self-heal --verbose`
  // (e.g. from the dashboard's Self-Heal panel) actually surfaces sourcevision/
  // rex/hench's own verbose output, not just this outer process's.
  const verboseFlag = rest.includes("--debug") ? ["--debug"] : rest.includes("--verbose") ? ["--verbose"] : [];

  // Resolve whether the pre-execution confirmation prompt should be bypassed.
  // CLI flags (--auto, --yes) win over the project config setting.
  // In capture-only mode the prompt is skipped entirely (no hench run risk).
  const configAutoConfirm = readSelfHealAutoConfirm(dir);
  const autoConfirmResolution = resolveAutoConfirm({ argv: rest, configAutoConfirm });

  const shTag = cyan("[self-heal]");
  if (captureOnly) {
    console.log(`${shTag} ${bold("capture-only")} — analyze → recommend → persist to PRD (no hench run)${includeStructural ? "" : dim(" (excluding structural findings)")}`);
  } else {
    console.log(`${shTag} starting ${bold(String(iterCount))} iteration${iterCount === 1 ? "" : "s"}${includeStructural ? "" : dim(" (excluding structural findings)")}`);
  }

  // Mark every child process spawned by this command so that newly-created
  // PRD items (via rex recommend --accept, hench MCP add_item, etc.) receive
  // the "self-heal" tag at creation time. Rex reads this env var in
  // packages/rex/src/store/self-heal-tag.ts.
  const prevSelfHealEnv = process.env.NDX_SELF_HEAL;
  process.env.NDX_SELF_HEAL = "1";

  let prevFindingCount = Infinity;
  let baselineHealth = readCodeHealthMetrics(dir);

  // In capture-only mode iterCount is always 1, so the loop runs exactly once.
  for (let i = 1; i <= iterCount; i++) {
    if (!captureOnly) {
      console.log(`\n${shTag} ${bold(`── iteration ${i}/${iterCount} ──`)}\n`);
    }

    const stepTotal = captureOnly ? 3 : 5;

    console.log(`${shTag} step 1/${stepTotal}: sourcevision analyze --deep --full`);
    await runOrDie(tools.sourcevision, ["analyze", "--deep", "--full", ...verboseFlag, dir]);

    if (!captureOnly) {
      // Regression guard: compare file-level code health metrics to baseline
      const currentHealth = readCodeHealthMetrics(dir);
      if (baselineHealth && currentHealth && i > 1 && reportSelfHealRegression(dir, shTag, i, baselineHealth, currentHealth)) {
        break;
      }
      // Update baseline for next iteration
      if (currentHealth) baselineHealth = currentHealth;
    }

    console.log(`\n${shTag} step 2/${stepTotal}: rex recommend --actionable-only`);
    await runOrDie(tools.rex, ["recommend", "--actionable-only", ...structuralFlag, ...verboseFlag, dir]);

    // Pre-execution approval gate (iteration 1 only, skipped in capture-only mode):
    // print the queued task list and require user confirmation before any PRD
    // write or hench run. Declining exits non-zero before step 3 so the PRD
    // remains unmodified.
    if (!captureOnly && i === 1) {
      const { code: jsonCode, stdout: jsonOut } = await runCapture(
        tools.rex,
        ["recommend", "--actionable-only", ...structuralFlag, "--format=json", dir],
      );
      const summary = jsonCode === 0
        ? parseRecommendationsJson(jsonOut)
        : { tasks: [], totalFindings: 0 };
      const summaryText = formatQueuedTaskSummary({
        summary,
        currentIteration: 1,
        totalIterations: iterCount,
      });

      console.log(`\n${shTag} ${bold("pre-execution confirmation")}`);
      const decision = await runConfirmationPrompt({
        summaryText,
        autoConfirm: autoConfirmResolution.autoConfirm,
        isTTY: Boolean(process.stdin && process.stdin.isTTY),
      });

      if (decision.decision === "no-tty") {
        // runConfirmationPrompt already wrote the explanatory message to stderr.
        exitWithCleanup(1);
      }
      if (decision.decision === "decline") {
        console.log(`\n${shTag} ${yellow("cancelled by user — no PRD writes or hench runs performed.")}`);
        exitWithCleanup(1);
      }
      if (decision.decision === "auto" && autoConfirmResolution.source === "config") {
        console.log(`${shTag} ${dim("(bypassed prompt via selfHeal.autoConfirm config)")}`);
      }
    }

    const acceptStartedAt = new Date();
    const beforeItemCount = countPrdTreeItems(dir);
    console.log(`\n${shTag} step 3/${stepTotal}: rex recommend --actionable-only --accept ${dim(`(started ${acceptStartedAt.toISOString()}, tree size ${beforeItemCount ?? "?"})`)}`);
    await runOrDie(tools.rex, ["recommend", "--actionable-only", "--accept", ...structuralFlag, ...verboseFlag, dir]);
    const acceptFinishedAt = new Date();
    const afterItemCount = countPrdTreeItems(dir);
    if (beforeItemCount !== null && afterItemCount !== null) {
      const added = afterItemCount - beforeItemCount;
      const elapsedSec = ((acceptFinishedAt.getTime() - acceptStartedAt.getTime()) / 1000).toFixed(1);
      const summary = `added ${added} PRD item${added === 1 ? "" : "s"} (tree: ${beforeItemCount} → ${afterItemCount}) in ${elapsedSec}s, finished ${acceptFinishedAt.toISOString()}`;
      console.log(`${shTag} ${added > 0 ? green(summary) : dim(summary)}`);
    }

    // Capture-only: steps 1–3 complete. Exit without running hench or acknowledging.
    if (captureOnly) {
      continue; // iterCount === 1, so the loop ends here
    }

    const modelFlagSummary = modelFlags.length > 0 ? ` ${modelFlags.join(" ")}` : "";
    console.log(`\n${shTag} step 4/5: hench run --auto --loop --self-heal --tags=self-heal${yes ? " --yes" : ""}${modelFlagSummary}`);
    await runAgentOrDie(["run", "--auto", "--loop", "--self-heal", "--tags=self-heal", ...yesFlag, ...modelFlags, ...verboseFlag, dir]);

    console.log(`\n${shTag} step 5/5: acknowledge completed findings`);
    await runOrDie(tools.rex, ["recommend", "--acknowledge-completed", ...verboseFlag, dir]);

    // Check progress: count remaining findings (same filter as accept step)
    const { code, stdout } = await runCapture(tools.rex, ["recommend", "--actionable-only", ...structuralFlag, "--format=json", dir]);
    if (code === 0 && stdout.trim()) {
      try {
        const remaining = JSON.parse(stdout.trim());
        const currentCount = remaining.filter(r => r.level === "task").reduce((sum, r) => sum + (r.meta?.findingCount ?? 0), 0);

        if (currentCount === 0) {
          console.log(`\n${shTag} ${green("all findings resolved")} after iteration ${i}.`);
          break;
        }
        if (currentCount >= prevFindingCount) {
          console.log(`\n${shTag} ${yellow(`no improvement after iteration ${i} (${currentCount} findings remaining). Stopping.`)}`);
          break;
        }
        console.log(`\n${shTag} ${currentCount} findings remaining (was ${prevFindingCount === Infinity ? "unknown" : prevFindingCount}).`);
        prevFindingCount = currentCount;
      } catch {
        // JSON parse failed — continue without progress tracking
      }
    }
  }

  if (prevSelfHealEnv === undefined) {
    delete process.env.NDX_SELF_HEAL;
  } else {
    process.env.NDX_SELF_HEAL = prevSelfHealEnv;
  }

  if (captureOnly) {
    console.log(`\n${shTag} ${green("capture complete")} — recommendations written to PRD as tagged items`);
  } else {
    console.log(`\n${shTag} ${green("completed")}`);
  }
  exitWithCleanup(0);
}

async function handleExport(rest) {
  try {
    const code = await runExport(rest);
    exitWithCleanup(code);
  } catch (err) {
    if (err instanceof ExitRequest) throw err;
    console.error(formatError(err));
    exitWithCleanup(1);
  }
}

/**
 * `ndx config accept [dir]` — delegates to `hench config accept`, which takes
 * n-dx's own config as reviewed (what `ndx work --accept-config-changes` does)
 * without starting a run. Spawned, as `ndx trust accept` is: the record lives
 * in hench, and this tier imports no package for it.
 */
async function handleConfigAccept(rest) {
  const code = await run(tools.hench, ["config", "accept", ...extractFlags(rest), resolveTrailingDir(rest)]);
  exitWithCleanup(code);
}

async function handleConfig(rest) {
  if (rest.find((a) => !a.startsWith("-")) === "accept") return handleConfigAccept(rest);
  try {
    await runConfig(rest, {
      extensionConfigChecker: (name, dir, home) =>
        configCheckerByName(name, { builtinCommands: builtinCommandNames(), projectDir: dir, home }),
    });
  } catch (err) {
    console.error(formatError(err));
    exitWithCleanup(1);
  }
}

async function handleAuth(rest) {
  try {
    const code = await runAuthCheck(rest);
    exitWithCleanup(code);
  } catch (err) {
    if (err instanceof ExitRequest) throw err;
    console.error(formatError(err));
    exitWithCleanup(1);
  }
}

// ── Delegated rex commands ────────────────────────────────────────────────────

async function handleValidate(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["validate", ...flags, dir]);
  exitWithCleanup(0);
}

async function handleFix(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["fix", ...flags, dir]);
  exitWithCleanup(0);
}

async function handleHealth(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["health", ...flags, dir]);
  exitWithCleanup(0);
}

async function handleReport(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["report", ...flags, dir]);
  exitWithCleanup(0);
}

async function handleVerify(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["verify", ...flags, dir]);
  exitWithCleanup(0);
}

async function handleUpdate(rest) {
  // First positional arg is the item ID, not a dir
  requireInit(process.cwd(), ["rex"]);
  await runOrDie(tools.rex, ["update", ...rest]);
  exitWithCleanup(0);
}

async function handleRemove(rest) {
  // First positional arg is the item ID (or level), not a dir
  requireInit(process.cwd(), ["rex"]);
  await runOrDie(tools.rex, ["remove", ...rest]);
  exitWithCleanup(0);
}

async function handleMove(rest) {
  // First positional arg is the item ID, not a dir — see resolveTrailingDir.
  requireInit(resolveTrailingDir(rest), ["rex"]);
  await runOrDie(tools.rex, ["move", ...rest]);
  exitWithCleanup(0);
}

/**
 * `ndx log` — append a structured entry to the rex execution log.
 *
 * Delegates to `rex log`, the CLI route for `append_log`. Exists so a hench
 * run can log to `.rex/execution-log.jsonl` in a session with no rex MCP
 * server connected — the ordinary case for a `claude`/`codex` CLI-provider
 * spawn, where the workflow's log step would otherwise be impossible.
 *
 * First positional arg is the event name, not a dir — same shape as `move`.
 */
async function handleLog(rest) {
  // First positional arg is the event name, not a dir — see resolveTrailingDir.
  requireInit(resolveTrailingDir(rest), ["rex"]);
  await runOrDie(tools.rex, ["log", ...rest]);
  exitWithCleanup(0);
}

async function handleReshape(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["reshape", ...flags, dir]);
  exitWithCleanup(0);
}

async function handleReorganize(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["reorganize", ...flags, dir]);
  exitWithCleanup(0);
}

async function handlePrune(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["prune", ...flags, dir]);
  exitWithCleanup(0);
}

async function handleNext(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["next", ...flags, dir]);
  exitWithCleanup(0);
}

/**
 * `ndx prd <export|import>` — the portable PRD bundle.
 *
 * A subcommand group rather than two top-level commands: `ndx export` already
 * publishes the static dashboard, and a top-level `ndx import` would read as
 * the analyze-from-a-spec import. Both subcommands spawn rex, per the
 * spawn-only orchestration rule.
 *
 * `import` maps to rex's `import-bundle` because plain `rex import` is a
 * long-standing alias for `rex analyze`.
 */
const PRD_SUBCOMMANDS = { export: "export", import: "import-bundle" };

async function handlePrd(rest) {
  const subIndex = rest.findIndex((a) => !a.startsWith("-"));
  const sub = subIndex === -1 ? undefined : rest[subIndex];
  // Own-property lookup only: a plain read would resolve "constructor" and
  // friends to Object.prototype members and spawn them as rex commands.
  const rexCommand =
    sub && Object.hasOwn(PRD_SUBCOMMANDS, sub) ? PRD_SUBCOMMANDS[sub] : undefined;

  if (!rexCommand) {
    console.error(
      sub
        ? `Error: [${CLI_ERROR_CODES.UNKNOWN_COMMAND}] Unknown 'ndx prd' subcommand: ${sub}`
        : `Error: [${CLI_ERROR_CODES.UNKNOWN_COMMAND}] Missing 'ndx prd' subcommand`,
    );
    console.error("Hint: Run 'ndx prd export --out=<path>' or 'ndx prd import --in=<path>'.");
    exitWithCleanup(1);
    return;
  }

  // Drop the subcommand token by position — a directory argument could
  // legitimately be named "export".
  const args = [...rest.slice(0, subIndex), ...rest.slice(subIndex + 1)];

  // Value-carrying flags must be written --flag=value at this tier. The
  // orchestrator keeps only `-`-prefixed tokens and reads the last bare token
  // as the project directory, so in `--out bundle.json` the path would be
  // dropped from the spawn — rex would receive `--out <dir>` and try to write
  // the bundle over the project directory itself. rex's own parser accepts
  // the space form; the garbling is purely this tier, so reject it here with
  // the spelling that works.
  const PRD_VALUE_FLAGS = ["--out", "--in", "--item", "--format"];
  const bareFlag = args.find((a) => PRD_VALUE_FLAGS.includes(a));
  if (bareFlag) {
    console.error(`Error: [${CLI_ERROR_CODES.GENERIC}] ${bareFlag} needs a value.`);
    console.error(
      `Hint: Write it as ${bareFlag}=<value> — 'ndx prd' does not support the space-separated form.`,
    );
    exitWithCleanup(1);
    return;
  }

  const dir = resolveDir(args);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(args);
  await runOrDie(tools.rex, [rexCommand, ...flags, dir]);
  exitWithCleanup(0);
}

async function handleTree(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["tree", ...flags, dir]);
  exitWithCleanup(0);
}

async function handleTreeDiff(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["rex"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.rex, ["tree-diff", ...flags, dir]);
  exitWithCleanup(0);
}

// ── Delegated sourcevision commands ───────────────────────────────────────────

async function handleReset(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["sourcevision"]);
  await runOrDie(tools.sourcevision, ["reset", dir]);
  exitWithCleanup(0);
}

/**
 * Print the SDLC readiness scorecard.
 *
 * Flags are forwarded so `--json` reaches the delegate; the scorecard is
 * sourcevision's to compute and format, and this only spawns it.
 */
async function handleReadiness(rest) {
  const dir = resolveDir(rest);
  requireInit(dir, ["sourcevision"]);
  const flags = extractFlags(rest);
  await runOrDie(tools.sourcevision, ["readiness", ...flags, dir]);
  exitWithCleanup(0);
}

/**
 * Render the isometric architecture map.
 *
 * Unlike the other delegated sourcevision commands this does not require
 * `.sourcevision/` — `--source=scan` derives zones straight from the file tree,
 * which is the whole point of the map working on an un-analyzed project.
 */
async function handleIso(rest) {
  const dir = resolveDir(rest);
  const flags = rest.filter((a) => a.startsWith("-"));
  const scanning = flags.some((a) => a === "--source=scan");
  if (!scanning) requireInit(dir, ["sourcevision"]);
  await runOrDie(tools.sourcevision, ["iso", dir, ...flags]);
  exitWithCleanup(0);
}

// ── Delegated graview commands ───────────────────────────────────────────────

/**
 * Project the PRD, the analysis and the runs into Graview and drive the
 * graview CLI on the result: `ndx graview <emit|check|describe|serve|mcp|info>
 * [dir] [flags]`. The adapter resolves the directory and the binary itself
 * (flags such as `--place <slug>` take values, so the positional cannot be
 * picked out here), and says when the project has no PRD.
 */
async function handleGraview(rest) {
  await runOrDie(tools.graview, rest.length > 0 ? rest : ["help"]);
  exitWithCleanup(0);
}

// ── Delegated hench commands ─────────────────────────────────────────────────

async function handleShow(rest) {
  // First positional arg is the run ID, not a dir
  requireInit(process.cwd(), ["hench"]);
  await runOrDie(tools.hench, ["show", ...rest]);
  exitWithCleanup(0);
}

function handleRenamedCommand(oldName, newName, aliasName) {
  console.error(`Error: 'ndx ${oldName}' has been renamed.`);
  console.error(`Use 'ndx ${newName}' (or the short alias 'ndx ${aliasName}') instead.`);
  exitWithCleanup(1);
}

/**
 * The id of the first pending task titled `title` in `items`, searched depth
 * first, or null.
 */
function findPendingTaskId(items, title) {
  if (!Array.isArray(items)) return null;
  for (const item of items) {
    if (item.status === "pending" && item.title === title) {
      return item.id;
    }
    const found = findPendingTaskId(item.children, title);
    if (found) return found;
  }
  return null;
}

async function handlePairProgramming(rest) {
  const flags = extractFlags(rest);
  const positionals = rest.filter((a) => !a.startsWith("-"));
  const description = positionals[0] ?? null;

  if (!description) {
    console.error("Error: missing required argument <description>");
    console.error('Usage: ndx pair-programming "<description>" [dir]');
    console.error('       ndx bicker "<description>" [dir]');
    console.error('Example: ndx pair-programming "fix failing tests"');
    exitWithCleanup(1);
    return;
  }

  const dir = positionals.length >= 2 ? positionals[positionals.length - 1] : process.cwd();
  requireInit(dir, ["hench"]);

  const isDryRun = flags.includes("--dry-run");
  const skipReview = flags.includes("--skip-review");
  const noContext = flags.includes("--no-context");
  const skipFeedback = flags.includes("--skip-feedback");

  const primaryVendor = readLLMVendor(dir);
  if (!isDryRun && !primaryVendor) {
    console.error("Error: No LLM vendor configured for this project.");
    console.error("Hint: Run 'ndx config llm.vendor claude', 'ndx config llm.vendor codex', or 'ndx config llm.vendor local' to configure a vendor.");
    exitWithCleanup(1);
  }

  // ── Context assembly ─────────────────────────────────────────────────────
  let contextFilePath = null;
  if (!noContext) {
    const { text, warnings } = assembleNdxContext(dir);
    for (const w of warnings) {
      process.stderr.write(`⚠ pair-programming: ${w}\n`);
    }
    if (text) {
      contextFilePath = writeNdxContextFile(text);
    }
  }

  // Remove description and pair-programming-specific flags from args forwarded to hench
  let descriptionRemoved = false;
  const henchArgs = rest.filter((a) => {
    if (!descriptionRemoved && !a.startsWith("-") && a === description) {
      descriptionRemoved = true;
      return false;
    }
    return a !== "--skip-review" && a !== "--no-context" && a !== "--skip-feedback";
  });

  // Inject context file path into hench args
  if (contextFilePath) {
    henchArgs.push(`--context-file=${contextFilePath}`);
  }

  const remediationContextPaths = [];
  let createdTaskId = null;
  try {
    // ── Step 0: create temporary task in PRD ────────────────────────────────
    process.stderr.write("⚠ pair-programming: creating temporary task...\n");

    const readRexStatus = () => JSON.parse(execFileSync(process.execPath, [
      tools.rex,
      "status",
      "--format=json",
      dir,
    ], { encoding: "utf-8", stdio: "pipe" }));

    // Get PRD status to find an epic to use as parent
    const statusData = readRexStatus();
    const firstEpic = statusData.items?.find((item) => item.level === "epic");
    const epicId = firstEpic?.id;
    if (!epicId) {
      console.error("Error: no epics found in PRD");
      exitWithCleanup(1);
      return;
    }

    // Create task under the first epic
    const addCode = await run(tools.rex, [
      "add",
      "task",
      `--title=${description}`,
      `--parent=${epicId}`,
      dir,
    ]);
    if (addCode !== 0) {
      console.error("Error: failed to create task in PRD");
      exitWithCleanup(addCode);
      return;
    }

    // Get the task ID by querying the PRD again for a pending task with this title
    createdTaskId = findPendingTaskId(readRexStatus().items, description);
    if (!createdTaskId) {
      console.error("Error: could not determine created task ID");
      exitWithCleanup(1);
      return;
    }
    process.stderr.write(`✓ created task ${createdTaskId}\n`);

    // ── Step 1: primary vendor work ────────────────────────────────────────
    const primaryCode = await run(tools.hench, ["run", `--task=${createdTaskId}`, ...henchArgs], AGENT_RUN_ENV);
    if (primaryCode !== 0) {
      exitWithCleanup(primaryCode);
      return;
    }

    // ── Step 2: cross-vendor review ──────────────────────────────────────────
    if (!isDryRun && !skipReview && primaryVendor) {
      const settings = await readReviewerSettings(dir, primaryVendor);
      for (const w of settings.warnings) {
        process.stderr.write(`⚠ pair-programming: ${w}\n`);
      }
      const reviewer = resolveReviewerVendor(primaryVendor, settings.vendor);
      const model = settings.modelFor(reviewer);
      const testCommand = await readRexTestCommand(dir, {
        onRestricted: (note) => process.stderr.write(`⚠ pair-programming: ${note}\n`),
      });
      const border = "─".repeat(60);

      // ── Steps 2–3: review, then up to `rounds` remediation cycles ─────────
      // --skip-feedback reviews once and never remediates.
      const { result: finalResult } = await runReviewRounds({
        rounds: skipFeedback ? 0 : settings.rounds,
        review: async (round) => {
          if (round > 1) {
            process.stdout.write(`\n${border}\nReview Round ${round} (${reviewer})\n${border}\n\n`);
          }
          const result = await runCrossVendorReview({
            dir,
            reviewer,
            model,
            testCommand,
            contextFiles: contextFilePath ? [contextFilePath] : undefined,
            // The reviewer CLI and the shell test command are spawned detached so a
            // timeout can group-signal their descendants; registering them here is what
            // keeps Ctrl-C working, since a detached child is no longer in this
            // process's foreground group. See doNotTrack in pair-programming.js.
            registerChild: childTracker.register,
          });
          process.stdout.write(formatReviewBanner(reviewer, result) + "\n");
          return result;
        },
        remediate: async (result, pass) => {
          // Read original context text (if any) to include in remediation context
          let priorContext;
          if (contextFilePath) {
            try { priorContext = readFileSync(contextFilePath, "utf-8"); } catch { /* ignore */ }
          }
          const remediationContextPath = writeNdxContextFile(
            buildRemediationContext(result.feedback, description, priorContext),
          );
          remediationContextPaths.push(remediationContextPath);

          process.stdout.write(
            `\n${border}\nRemediation Pass ${pass} of ${settings.rounds} — reviewer found issues; invoking primary for corrections\n${border}\n\n`,
          );

          // Build remediation hench args: same as primary but replace context file
          const remediationArgs = henchArgs
            .filter((a) => !a.startsWith("--context-file="))
            .concat(`--context-file=${remediationContextPath}`);

          await run(tools.hench, ["run", `--task=${createdTaskId}`, ...remediationArgs], AGENT_RUN_ENV);
        },
      });

      if (!finalResult.skipped && !finalResult.passed) {
        exitWithCleanup(finalResult.exitCode ?? 1);
        return;
      }
    }
  } finally {
    // Clean up all temp context files regardless of outcome
    for (const p of [contextFilePath, ...remediationContextPaths]) {
      if (p) { try { rmSync(p, { force: true }); } catch { /* ignore */ } }
    }
  }

  exitWithCleanup(0);
}

function handleHelp(rest) {
  // Machine-readable effects declarations — what the dashboard's command
  // manifest serves. JSON only: the human view of a declaration is the
  // preflight banner the command itself prints.
  if (rest.includes("--effects")) {
    process.stdout.write(JSON.stringify({ effects: COMMAND_EFFECTS }, null, 2) + "\n");
    exitWithCleanup(0);
  }
  const query = rest.filter((a) => !a.startsWith("-")).join(" ");
  if (!query) {
    showMainHelp();
    exitWithCleanup(0);
  }
  // If query is a tool name, show its subcommand summary with navigation hints
  const toolHelp = formatToolHelp(query);
  if (toolHelp) {
    console.log(toolHelp);
    exitWithCleanup(0);
  }
  // If query matches an orchestration command, show its help
  if (showCommandHelp(query)) {
    exitWithCleanup(0);
  }
  // Otherwise search across all help content
  const results = searchHelp(query);
  console.log(formatSearchResults(results, query));
  exitWithCleanup(0);
}

/**
 * `ndx <name>` for a name no built-in owns: run the enabled extension command
 * that claims it, or report an unknown command — with the reason when an
 * extension claims the name but cannot run. An unapproved extension's first
 * run asks on the terminal; without one it is refused with exit 2.
 */
async function handleExtensionCommand(command, rest) {
  const { version } = JSON.parse(readFileSync(join(__dir, "package.json"), "utf-8"));
  const resolveOptions = { builtinCommands: builtinCommandNames(), ndxVersion: version };
  let resolution = resolveExtensionCommand(command, resolveOptions);
  const answer = await approveOnFirstRun(resolution, command, { confirm: terminalConfirm(), out: (line) => console.log(line) });
  if (answer === "interrupted") {
    exitWithCleanup(PROMPT_INTERRUPTED_EXIT_CODE);
    return;
  }
  if (answer === "approved") {
    resolution = resolveExtensionCommand(command, resolveOptions);
  }
  switch (resolution.kind) {
    case "run": {
      const name = resolution.ext.name;
      const config = await loadExtensionConfig({ dir: process.cwd(), home: resolution.home, name });
      const violations = configCheckerFor(resolution.ext).check(config);
      if (violations.length > 0) {
        console.error(`Error: 'ndx ${command}' has a config section extensions.${name} that does not match its configSchema:`);
        for (const violation of violations) console.error(`  ${violation.message}`);
        console.error(`  fix: ndx config extensions.${name}.<key> <value>`);
        exitWithCleanup(EXTENSION_REFUSED_EXIT_CODE);
        return;
      }
      let env;
      try {
        env = extensionEnvironment({ name, home: resolution.home, ndxVersion: version, config });
      } catch (err) {
        console.error(`Error: 'ndx ${command}' could not prepare its state folder under ${resolution.home} (${err.code ?? err.message}) — fix: make the n-dx home writable, or set NDX_HOME`);
        exitWithCleanup(EXTENSION_REFUSED_EXIT_CODE);
        return;
      }
      // The extension owns Ctrl+C while it runs: it shares the terminal, and
      // runExtensionCommand forwards SIGTERM/SIGHUP and waits, so ndx's
      // kill-and-exit handlers stand down.
      signalHandlers.dispose();
      let code;
      try {
        code = await runExtensionCommand({ bin: resolution.bin, args: rest, spawn: spawnTracked, env });
      } finally {
        releaseExtensionConfig(env);
      }
      exitWithCleanup(code);
      return;
    }
    case "refused":
      console.error(resolution.message);
      exitWithCleanup(EXTENSION_REFUSED_EXIT_CODE);
      return;
    case "unavailable":
      handleUnknownCommand(command, resolution.hint);
      return;
    default:
      handleUnknownCommand(command);
  }
}

function handleUnknownCommand(command, extensionHint) {
  const allCommands = [...getOrchestratorCommands(), "help"];
  const typoHint = formatTypoSuggestion(command, allCommands, "ndx ");
  console.error(`Error: [${CLI_ERROR_CODES.UNKNOWN_COMMAND}] Unknown command: ${command}`);
  if (extensionHint) {
    console.error(`Hint: ${extensionHint}`);
  } else if (typoHint) {
    console.error(`Hint: ${typoHint}`);
  } else {
    console.error("Hint: Run 'ndx --help' to see available commands, or 'ndx help <keyword>' to search.");
  }
  exitWithCleanup(1);
}

/**
 * The main help page, with the enabled extension commands. An extension
 * problem never costs the user the built-in help: it is printed without the
 * Extensions section, and the problem goes to stderr with the fix.
 */
function showMainHelp() {
  const { version } = JSON.parse(readFileSync(join(__dir, "package.json"), "utf-8"));
  let extensions = [];
  try {
    extensions = listExtensionCommands({ builtinCommands: builtinCommandNames(), ndxVersion: version });
  } catch (err) {
    console.error(`Warning: extension commands are not listed (${err.message}) — fix: ndx extensions doctor`);
  }
  console.log(formatMainHelp({ extensions }));
}

// ── Command dispatch map ─────────────────────────────────────────────────────

/**
 * Maps each CLI command name to its handler.
 * All handlers accept (rest: string[]) as their sole argument.
 * Commands that require extra arguments use a wrapper closure.
 *
 * Keeping this as a data structure rather than a switch statement limits
 * the command-dispatch path to a single Map.get + invoke, making it easy
 * to audit the full command surface and reducing fan-out in main().
 */
const COMMAND_DISPATCH = new Map([
  // ── Core commands ──
  ["version",           handleVersion],
  ["which",             handleWhich],
  ["help",              handleHelp],
  ["init",              handleInit],
  ["migrate-layout",    handleMigrateLayout],
  ["migrate",           handleMigrate],
  ["analyze",           handleAnalyze],
  ["recommend",         handleRecommend],
  ["plan",              handlePlan],
  ["add",               handleAdd],
  ["refresh",           handleRefresh],
  ["work",              handleWork],
  ["status",            handleStatus],
  ["trust",             handleTrust],
  ["usage",             handleUsage],
  ["claim",             handleClaim],
  ["ci",                handleCI],
  ["dev",               handleDev],
  ["start",             (rest) => handleStart(rest, "start")],
  ["web",               (rest) => handleStart(rest, "web")],
  ["hub",               handleHub],
  ["extensions",        handleExtensions],
  ["mcp",              handleMcpShim],
  ["export",            handleExport],
  ["install-sample",    (rest) => handleInstallSample(rest, { rexScript: tools.rex })],
  ["destroy-sample",    (rest) => handleDestroySample(rest, { rexScript: tools.rex })],
  ["config",            handleConfig],
  ["auth",              handleAuth],
  ["self-heal",         handleSelfHeal],
  // ── Delegated rex commands ──
  ["validate",          handleValidate],
  ["fix",               handleFix],
  ["health",            handleHealth],
  ["report",            handleReport],
  ["verify",            handleVerify],
  ["update",            handleUpdate],
  ["remove",            handleRemove],
  ["move",              handleMove],
  ["log",               handleLog],
  ["reshape",           handleReshape],
  ["reorganize",        handleReorganize],
  ["prune",             handlePrune],
  ["next",              handleNext],
  ["tree",              handleTree],
  ["tree-diff",         handleTreeDiff],
  ["prd",               handlePrd],
  // ── Delegated sourcevision commands ──
  ["reset",             handleReset],
  ["readiness",         handleReadiness],
  ["iso",               handleIso],
  // ── Delegated graview commands ──
  ["graview",           handleGraview],
  // ── Delegated hench commands ──
  ["show",              handleShow],
  // ── Renamed: single-command / sc → pair-programming / bicker ──
  ["single-command",    () => handleRenamedCommand("single-command", "pair-programming", "bicker")],
  ["sc",                () => handleRenamedCommand("sc", "pair-programming", "bicker")],
  // ── Pair-programming (cross-vendor review) ──
  ["pair-programming",  handlePairProgramming],
  ["bicker",            handlePairProgramming],
]);

// ── Module-level setup ───────────────────────────────────────────────────────

const tools = {
  rex: resolveToolPath("packages/rex"),
  hench: resolveToolPath("packages/hench"),
  sourcevision: resolveToolPath("packages/sourcevision"),
  sv: resolveToolPath("packages/sourcevision"),
  web: resolveToolPath("packages/web"),
  graview: resolveToolPath("packages/graview"),
};
const installSignalHandlers = () => installTrackedChildProcessHandlers({
  tracker: childTracker,
  signals: ["SIGINT", "SIGTERM", "SIGHUP"],
  onSignal: async (signal) => {
    const signalExitCode = signal === "SIGHUP" ? 129 : signal === "SIGINT" ? 130 : 143;
    await flushAndExit(signalExitCode);
  },
});
let signalHandlers = installSignalHandlers();

// A dashboard that spawned this command and was then killed outright (on
// Windows every external kill is TerminateProcess) ran no cleanup: stop as if
// it had sent SIGTERM, taking every tracked child's tree with us.
watchParentProcess({ onParentGone: () => (keepUnsavedRun ? flushAndExit(143) : signalHandlers.handleSignal("SIGTERM")) });

// Windows GitHub Actions runners can launch Node without a console. In that
// case there is no Ctrl+C event to generate or attach to, even for a detached
// child. The CI cleanup regression uses this IPC relay only in that headless
// test configuration: emitting SIGINT runs the same listener installed above,
// while its acknowledgement proves the listener received the interruption
// before the test begins checking reaped PIDs.
if (process.env.NDX_TEST_INTERRUPT_IPC === "1" && typeof process.send === "function") {
  process.on("message", (message) => {
    if (message?.type !== "ndx-test-interrupt" || message.signal !== "SIGINT") return;

    process.emit("SIGINT");
    process.send({ type: "ndx-test-interrupt-received", signal: "SIGINT" });
  });
}

// Catch unhandled errors at the top level — never show stack traces
process.on("uncaughtException", (err) => {
  if (err instanceof ExitRequest) {
    void flushAndExit(err.code);
    return;
  }
  console.error(formatError(err));
  void flushAndExit(1);
});
process.on("unhandledRejection", (err) => {
  if (err instanceof ExitRequest) {
    void flushAndExit(err.code);
    return;
  }
  console.error(formatError(err));
  void flushAndExit(1);
});

// ── Main dispatch ────────────────────────────────────────────────────────────

try {
  await main();
  await flushAndExit(0);
} catch (err) {
  if (err instanceof ExitRequest) {
    await flushAndExit(err.code);
  } else {
    console.error(formatError(err));
    await flushAndExit(1);
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);

  // ── Update check (non-blocking) ─────────────────────────────────────────
  // Detect quiet mode early so the notice can be suppressed if needed.
  // The check runs as a background Promise concurrently with command
  // execution; flushAndExit() races it against a 500 ms timeout.
  updateCheckQuiet = rest.some((a) => a === "--quiet" || a === "-q");
  cliVerbose = rest.some((a) => a === "--verbose" || a === "--debug");
  cliDebug = rest.some((a) => a === "--debug");
  // A command no built-in owns runs an extension (or is unknown), and its
  // output is the extension's own: no n-dx update notice joins its stderr.
  // A top-level flag (--version, --help) is still n-dx's.
  const builtin = builtinCommandNames().includes(command);
  const extension = Boolean(command) && !builtin;
  // The static-only batch path makes no network request, the registry
  // included: `ndx init --no-llm`, `ndx analyze --fast`, its delegated form
  // `ndx sv|sourcevision analyze --fast`, and `ndx plan --no-llm` (which runs
  // sourcevision with --fast).
  const staticRun =
    (command === "init" && rest.includes(INIT_NO_LLM_FLAG)) ||
    (command === "plan" && rest.includes("--no-llm")) ||
    (command === "analyze" && rest.includes("--fast")) ||
    ((command === "sv" || command === "sourcevision") && rest[0] === "analyze" && rest.includes("--fast"));
  if (!updateCheckQuiet && !staticRun &&!(extension && !command.startsWith("-"))) {
    try {
      const { version: currentVersion } = JSON.parse(
        readFileSync(join(__dir, "package.json"), "utf-8"),
      );
      pendingUpdateCheck = startUpdateCheck({ currentVersion });
    } catch {
      // Non-fatal — update check skipped if we can't read our own version.
    }
  }

  // Handle standard top-level version flags before normal command parsing.
  if (command === "-v" || command === "--version") {
    handleVersion(rest);
  }

  // Handle top-level help flags before normal command parsing.
  if (command === "--help" || command === "-h") {
    handleHelp(rest);
  }

  // ── Per-command --help ──────────────────────────────────────────────────
  const hasHelp = rest.some((a) => a === "--help" || a === "-h");
  if (hasHelp && command && showCommandHelp(command)) {
    exitWithCleanup(0);
  }

  // ── Resolve command timeout from project config ─────────────────────────
  // Load project config from the directory inferred from args (best-effort:
  // failure is silently ignored so a missing .n-dx.json never blocks startup).
  //
  // resolveExistingDir, not resolveDir: `rest` still holds the subcommand for a
  // tool-delegation call, so the last-positional rule would resolve
  // `ndx hench record --task=X` to ./record and read config from a path that
  // does not exist. The same misfire hits `ndx config llm`, where the
  // positional is a config key rather than a directory. This dir only says
  // where to LOOK — it is never an operation target — so requiring the
  // positional to be a real directory is safe here and wrong for the handler
  // call sites. For `config`, a positional that names a known config key is
  // never a directory even when one of that name exists on disk — the same
  // key-beats-directory tiebreaker the config handler itself applies
  // (isConfigKey); disagreeing here made `ndx config hench` read config from
  // ./hench and report an initialized project as stale.
  //
  // An extension command gets neither: n-dx resolves no project for an
  // extension, its arguments are its own, and it runs as long as it likes.
  const dir = extension
    ? process.cwd()
    : resolveExistingDir(rest, undefined, command === "config" ? { skip: isConfigKey } : undefined);
  const projectConfig = extension ? {} : await loadProjectConfig(dir).catch(() => ({}));
  // The subcommand is the first word that is not a flag or a flag's value: `ndx rex -q mcp .` and
  // `ndx rex --format json mcp .` are both the rex MCP server.
  const timeoutMs = extension ? 0 : resolveCommandTimeout(command ?? "", projectConfig, subcommandOf(command ?? "", rest));

  // Resolve BETA experimental flags from the same config read, so childEnv() can
  // forward them to sub-CLIs without a second filesystem hit.
  experimentalEnvFragment = experimentalEnv(projectConfig);

  // ── Stale-project detection (synchronous) ───────────────────────────────
  // Run before command dispatch so the notice can be shown after output.
  // Skipped for init (about to fix staleness), help, version, and quiet mode,
  // and for extension commands: n-dx resolves no project for an extension.
  // `analyze` needs no init, so a repository that is only analysed is not an
  // incomplete setup.
  const analyzeOnly = command === "analyze" && isAnalyzeOnlyProject(dir);
  if (!updateCheckQuiet && builtin && !STALE_CHECK_SKIP_COMMANDS.has(command) && !hasHelp && !analyzeOnly) {
    try {
      staleCheckResult = checkProjectStaleness(dir);
    } catch {
      // Non-fatal — stale check failure never blocks command execution.
    }
  }

  if (command && !hasHelp) noteLegacyLayoutOnce(command, dir);
  if (builtin && !hasHelp) noteIgnoredRootConfigOnce(dir);

  // ── Dispatch to command handler ─────────────────────────────────────────
  const runCommand = async () => {
    const handler = COMMAND_DISPATCH.get(command);
    if (handler) return handler(rest);

    // ── Tool delegation ─────────────────────────────────────────────────────
    if (tools[command]) {
      const code = await run(tools[command], rest);
      exitWithCleanup(code);
      return;
    }

    // ── Extension command, unknown command, or no command ──────────────────
    if (command) return handleExtensionCommand(command, rest);

    showMainHelp();
    exitWithCleanup(0);
  };

  if (timeoutMs > 0) {
    await withCommandTimeout(command ?? "", timeoutMs, runCommand);
  } else {
    await runCommand();
  }
}
