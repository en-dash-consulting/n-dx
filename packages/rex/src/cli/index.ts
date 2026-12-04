#!/usr/bin/env node

import { resolve, extname } from "node:path";
import { existsSync, statSync } from "node:fs";
import { usage } from "./commands/constants.js";
import { showCommandHelp } from "./help.js";
import { CLIError, handleCLIError, requireRexDir } from "./errors.js";
import { setQuiet, setVerbose, setDebug } from "./output.js";
import { CLI_ERROR_CODES, disableCwdCommandSearch, formatTypoSuggestion, suppressKnownDeprecations } from "@n-dx/llm-client";
import { isItemLevel } from "../schema/index.js";
import { resolveDir, resolveDirAfter } from "./resolve-dir.js";
import { resolveRexPaths } from "../store/index.js";
import { noteLegacyLayout } from "./legacy-layout-notice.js";
import { whenBackgroundWorkSettles } from "../core/background-work.js";

suppressKnownDeprecations();
// Windows: no bare command (git, gh, cmd.exe) is looked up in a project's
// directory before PATH, in this process or any child it starts.
disableCwdCommandSearch();

/** Post-write health warning — lazy-loaded to avoid startup cost. */
async function postWriteHealthWarning(dir: string, isJson: boolean): Promise<void> {
  try {
    const { warnOnStructureDegradation } = await import("./commands/health-warning.js");
    const { resolveStore } = await import("../store/index.js");
    const store = await resolveStore(resolveRexPaths(dir).rexDir);
    await warnOnStructureDegradation(store, isJson);
  } catch {
    // Non-fatal
  }
}

/**
 * How long to stay silent before telling the operator we are waiting on stdin.
 */
const STDIN_SILENCE_NOTICE_MS = 2_000;

/**
 * Read all data from stdin when input is piped (not a TTY).
 * Returns trimmed text, or empty string if stdin is a terminal.
 *
 * The read runs to EOF and is never cut short: a bound on the wait would
 * discard input from a slow producer, and losing a piped document is worse
 * than waiting for it. What is bounded is the *silence* — if nothing has
 * arrived after a couple of seconds we say so on stderr, once, so a caller
 * holding an open pipe sees why nothing is happening instead of staring at a
 * process that looks wedged.
 *
 * The hang this addresses was not really about stdin timing anyway: `rex add`
 * read stdin before deciding its mode, so manual mode waited on input it would
 * never use. That is fixed at the call site in `dispatchAdd`; this only makes
 * the remaining, legitimate waits legible.
 */
function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return Promise.resolve("");

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let settled = false;

    const notice = setTimeout(() => {
      if (chunks.length === 0 && !settled) {
        process.stderr.write(
          "rex: waiting for piped input on stdin — close the pipe (or press Ctrl-D) to continue.\n",
        );
      }
    }, STDIN_SILENCE_NOTICE_MS);

    const settle = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(notice);
      fn();
    };

    process.stdin.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      clearTimeout(notice); // Input is arriving; no need to explain the wait.
    });
    process.stdin.on("end", () =>
      settle(() => resolve(Buffer.concat(chunks).toString("utf-8").trim())),
    );
    process.stdin.on("error", (err) => settle(() => reject(err)));
  });
}

/** Keys that accept multiple values (accumulated into arrays). */
const MULTI_VALUE_KEYS = new Set(["file", "criterion", "capability-criterion", "remove-capability-criterion"]);
/** Keys that expect a following value when provided as `--key value`. */
const VALUE_KEYS = new Set([
  "model",
  "format",
  "parent",
  "area",
  "title",
  "description",
  "status",
  "priority",
  "epic",
  "chunk",
  "chunk-size",
  "acknowledge",
  "direction",
  "output",
  "out",
  "in",
  "host",
  "port",
  "group-by",
  "accept-llm",
  "detail",
  "run",
  "source",
  "type",
  "target",
  "relation",
  "under",
  "summary",
  "short-title",
  "migration",
  "cut-at",
  "before",
  "after",
  "proposed",
  "statement",
  ...MULTI_VALUE_KEYS,
]);

function parseArgs(argv: string[]): {
  command: string | undefined;
  positional: string[];
  flags: Record<string, string>;
  multiFlags: Record<string, string[]>;
} {
  const flags: Record<string, string> = {};
  const multiFlags: Record<string, string[]> = {};
  const positional: string[] = [];
  let command: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        const key = arg.slice(2, eq);
        const val = arg.slice(eq + 1);
        if (MULTI_VALUE_KEYS.has(key)) {
          (multiFlags[key] ??= []).push(val);
        }
        flags[key] = val;
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (VALUE_KEYS.has(key) && next && !next.startsWith("-")) {
          if (MULTI_VALUE_KEYS.has(key)) {
            (multiFlags[key] ??= []).push(next);
          }
          flags[key] = next;
          i++; // consume the value token
        } else {
          flags[key] = "true";
        }
      }
    } else if (arg === "-h") {
      flags.help = "true";
    } else if (arg === "-q") {
      flags.quiet = "true";
    } else if (arg === "-y") {
      flags.yes = "true";
    } else if (!command) {
      command = arg;
    } else {
      positional.push(arg);
    }
  }

  return { command, positional, flags, multiFlags };
}

/** Whether the PRD under `dir` uses the v2 layout (product/ and changes/). */
async function isV2Project(dir: string): Promise<boolean> {
  const { isV2Dir } = await import("./commands/v2-cli.js");
  return isV2Dir(dir);
}

/**
 * Split `rex product|change <sub> [ref] [dir]` positionals. A trailing
 * positional that is an existing directory is the project dir.
 */
function subcommandArgs(positional: string[]): { sub?: string; ref?: string; dir: string } {
  const [sub, ...rest] = positional;
  const last = rest[rest.length - 1];
  const lastIsDir = last !== undefined && existsSync(last) && statSync(last).isDirectory();
  const dir = lastIsDir ? resolve(last) : process.cwd();
  const refs = lastIsDir ? rest.slice(0, -1) : rest;
  if (refs.length > 1) throw new CLIError(`Unexpected argument: ${refs[1]}`, "Pass one id, then an optional project dir.");
  return { sub, ref: refs[0], dir };
}

/**
 * Resolve and dispatch the `add` command.
 *
 * The add command supports three modes with complex argument resolution:
 * 1. Manual mode: `rex add task --title="..." --parent=<id>`
 * 2. Smart mode:  `rex add "description" [dir]`
 * 3. File mode:   `rex add --file=ideas.txt [dir]`
 */
async function dispatchAdd(
  positional: string[],
  flags: Record<string, string>,
  multiFlags: Record<string, string[]>,
): Promise<void> {
  const firstArg = positional[0];
  const hasFileFlag = !!(multiFlags.file?.length || flags.file);

  // Manual mode detection:
  //   1. Positional level:  rex add task --title="..." --parent=<id>
  //   2. --level flag:      rex add --level=task --title="..." --parent=<id>
  //   3. --title flag only: rex add --title="..." (defaults to epic)
  const positionalLevel = firstArg && isItemLevel(firstArg);
  const flagLevel = flags.level && isItemLevel(flags.level);
  const isManualMode = positionalLevel || flagLevel || flags.title;

  // An unrecognised --level is a typo, not a description. Without this it fell
  // through to smart mode, which then waited on stdin for a description that
  // was never coming — the typo surfaced as a hang rather than as an error.
  if (flags.level && !flagLevel) {
    throw new CLIError(
      `Invalid --level "${flags.level}".`,
      "Valid levels are: epic, feature, task, subtask.",
    );
  }

  // Mode is decided entirely by argv, and stdin is read only by the branch that
  // can use it. Reading before this point made every invocation wait on the
  // piped-description form: with `stdio: "pipe"` and no writer, manual mode
  // hung forever with no output — including on argv errors, which never got as
  // far as being reported.
  if (isManualMode) {
    // On a v2 tree every add is a change-layer node, and `change` is a type there.
    const typed = positionalLevel || firstArg === "change";
    const v2Dir = resolveDirAfter(positional, typed ? 1 : 0);
    if (await isV2Project(v2Dir)) {
      const { cmdAddChange } = await import("./commands/add-change.js");
      await cmdAddChange(v2Dir, typed ? firstArg : undefined, flags, multiFlags);
      return;
    }
    const level = positionalLevel ? firstArg : flags.level;
    const dir = resolveDirAfter(positional, positionalLevel ? 1 : 0);
    const { cmdAdd } = await import("./commands/add.js");
    await cmdAdd(dir, level, flags, multiFlags);
    return;
  }

  // Smart and file mode take neither flag. Reject before reading stdin so the
  // misuse is an error rather than a wait on a description that never comes.
  if (multiFlags.criterion?.length || flags.criterion !== undefined || flags.source !== undefined) {
    throw new CLIError(
      "--criterion and --source need manual mode (--title).",
      'Usage: rex add <level> --title="..." --criterion="..." --source=<name>',
    );
  }

  // Smart mode is the only consumer of piped input.
  const stdinText = await readStdin();

  if (firstArg || flags.description || hasFileFlag || stdinText) {
    const { dir, descriptions } = resolveSmartAddArgs(positional, flags, multiFlags, stdinText);

    const hasDetectedFiles = (multiFlags.file?.length ?? 0) > (hasFileFlag ? 1 : 0);
    if (descriptions.length === 0 && !hasFileFlag && !hasDetectedFiles) {
      throw new CLIError(
        "Missing description or --file flag.",
        'Usage: rex add <level> --title="..." or rex add "<description>" ["<desc2>" ...] or rex add --file=ideas.txt or echo "desc" | rex add',
      );
    }
    if (await isV2Project(dir)) {
      const { cmdAddChangesFromDescriptions } = await import("./commands/add-change.js");
      await cmdAddChangesFromDescriptions(dir, descriptions, flags, multiFlags);
      return;
    }
    const { cmdSmartAdd } = await import("./commands/smart-add.js");
    await cmdSmartAdd(dir, descriptions, flags, multiFlags);
    return;
  }

  throw new CLIError(
    "Missing level, description, or --file flag.",
    'Usage: rex add <level> --title="..." or rex add "<description>" ["<desc2>" ...] or rex add --file=ideas.txt or echo "desc" | rex add',
  );
}

/**
 * Resolve smart-add arguments: separate directory from descriptions,
 * auto-detect file paths in positional args, and collect all description sources.
 */
function resolveSmartAddArgs(
  positional: string[],
  flags: Record<string, string>,
  multiFlags: Record<string, string[]>,
  stdinText: string,
): { dir: string; descriptions: string[] } {
  // Last positional may be a dir path — check if it's an existing directory
  let descParts = [...positional];
  let dir = process.cwd();
  const last = descParts[descParts.length - 1];
  if (last) {
    try {
      if (existsSync(last) && statSync(last).isDirectory()) {
        dir = resolve(last);
        descParts = descParts.slice(0, -1);
      }
    } catch {
      // Not a valid path — include in descriptions
    }
  }

  // Auto-detect file paths in positional arguments:
  // If a positional arg has a supported extension and the file exists,
  // treat it as a file import (as if --file was used).
  const FILE_EXTENSIONS = new Set([".md", ".markdown", ".txt", ".text", ".json", ".yaml", ".yml"]);
  const detectedFiles: string[] = [];
  const remainingDescs: string[] = [];
  for (const part of descParts) {
    const ext = extname(part).toLowerCase();
    if (FILE_EXTENSIONS.has(ext) && existsSync(part)) {
      detectedFiles.push(part);
    } else {
      remainingDescs.push(part);
    }
  }

  // Merge detected files into the --file multiFlags
  if (detectedFiles.length > 0) {
    const existingFiles = multiFlags.file ?? (flags.file ? [flags.file] : []);
    multiFlags.file = [...existingFiles, ...detectedFiles];
  }

  // Collect descriptions: remaining positional args + --description flag + piped stdin
  const descriptions: string[] = [...remainingDescs];
  if (flags.description) {
    descriptions.push(flags.description);
  }
  if (stdinText) {
    descriptions.push(stdinText);
  }

  return { dir, descriptions };
}

/**
 * Resolve and dispatch the `remove` command.
 *
 * Supports both `rex remove <id>` (auto-detect level) and
 * `rex remove <level> <id>` (explicit level).
 */
async function dispatchRemove(
  positional: string[],
  flags: Record<string, string>,
): Promise<void> {
  const REMOVABLE_LEVELS = new Set(["epic", "feature", "task"]);
  const firstArg = positional[0];
  let removeLevel: string | undefined;
  let removeId: string;

  if (firstArg && REMOVABLE_LEVELS.has(firstArg)) {
    removeLevel = firstArg;
    removeId = positional[1];
    if (!removeId) {
      throw new CLIError(
        `Missing ${removeLevel} ID.`,
        `Usage: rex remove ${removeLevel} <id>`,
      );
    }
  } else if (firstArg) {
    removeId = firstArg;
  } else {
    throw new CLIError(
      "Missing item ID.",
      "Usage: rex remove <epic|feature|task> <id> or rex remove <id>",
    );
  }

  const removeDir = resolveDirAfter(positional, removeLevel ? 2 : 1);
  requireRexDir(removeDir);

  if (await isV2Project(removeDir)) {
    if (removeLevel) {
      throw new CLIError(
        `This PRD uses the v2 layout, where items have a type, not a level ("${removeLevel}").`,
        "Usage: rex remove <id> (a change, task or subtask).",
      );
    }
    const { cmdRemoveChange } = await import("./commands/remove-change.js");
    await cmdRemoveChange(removeDir, removeId, flags);
    return;
  }

  const { cmdRemove } = await import("./commands/remove.js");
  await cmdRemove(removeDir, removeId, removeLevel, flags);
}

/** Dispatch a parsed CLI command to its handler. */
async function dispatchCommand(
  command: string,
  positional: string[],
  flags: Record<string, string>,
  multiFlags: Record<string, string[]>,
): Promise<void> {
  // Ensure .rex/ exists for commands that need it.
  // init creates it; analyze handles its own graceful fallback.
  // Commands whose first positional arg is an ID (not a dir) must handle
  // their own dir resolution and requireRexDir check inside the case block.
  const SKIP_DIR_CHECK = new Set([
    "init", "analyze", "import", "update", "move", "add", "reshape", "remove",
    "log", "parse-md", "product", "change", "branch", "migrate-diff",
    // Invoked by git with temp-file paths (%O %A %B) from any cwd —
    // there is no project dir to check.
    "merge-driver", "merge-state",
    // `release stamp <version> [dir]`: the dir is third, and a missing rex
    // directory is the command's no-op, not an error.
    "release",
  ]);
  if (!SKIP_DIR_CHECK.has(command)) {
    requireRexDir(resolveDir(positional));
  }

  switch (command) {
    case "init": {
      const { cmdInit } = await import("./commands/init.js");
      await cmdInit(resolveDir(positional), flags);
      break;
    }
    case "status": {
      const { cmdStatus } = await import("./commands/status.js");
      await cmdStatus(resolveDir(positional), flags);
      break;
    }
    case "tree": {
      const { cmdTree } = await import("./commands/tree.js");
      await cmdTree(resolveDir(positional), flags);
      break;
    }
    case "next": {
      const { cmdNext } = await import("./commands/next.js");
      await cmdNext(resolveDir(positional), flags);
      break;
    }
    case "add": {
      await dispatchAdd(positional, flags, multiFlags);
      await postWriteHealthWarning(resolveDir(positional), flags.format === "json");
      break;
    }
    case "update": {
      const id = positional[0];
      if (!id) {
        throw new CLIError(
          "Missing item ID.",
          "Usage: rex update <id> --status=<s> --priority=<p> --title=<t>",
        );
      }
      const dir = resolveDirAfter(positional, 1);
      const { cmdUpdate } = await import("./commands/update.js");
      await cmdUpdate(dir, id, flags, multiFlags);
      break;
    }
    case "move": {
      const id = positional[0];
      if (!id) {
        throw new CLIError(
          "Missing item ID.",
          "Usage: rex move <id> --parent=<new-parent-id>",
        );
      }
      const dir = resolveDirAfter(positional, 1);
      const { cmdMove } = await import("./commands/move.js");
      await cmdMove(dir, id, flags);
      break;
    }
    case "remove": {
      await dispatchRemove(positional, flags);
      break;
    }
    case "log": {
      const event = positional[0];
      if (!event) {
        throw new CLIError(
          "Missing event name.",
          'Usage: rex log <event> [--item=<id>] [--detail="..."] [dir]',
        );
      }
      const dir = resolveDirAfter(positional, 1);
      const { cmdLog } = await import("./commands/log.js");
      await cmdLog(dir, event, flags);
      break;
    }
    case "reshape": {
      const { cmdReshape } = await import("./commands/reshape.js");
      await cmdReshape(resolveDir(positional), flags);
      break;
    }
    case "prune": {
      const { cmdPrune } = await import("./commands/prune.js");
      await cmdPrune(resolveDir(positional), flags);
      break;
    }
    case "restore": {
      const { cmdRestore } = await import("./commands/restore.js");
      await cmdRestore(resolveDir(positional), flags);
      break;
    }
    case "validate": {
      const { cmdValidate } = await import("./commands/validate.js");
      await cmdValidate(resolveDir(positional), flags);
      break;
    }
    case "fix": {
      const { cmdFix } = await import("./commands/fix.js");
      await cmdFix(resolveDir(positional), flags);
      break;
    }
    case "usage": {
      const { cmdUsage } = await import("./commands/usage.js");
      await cmdUsage(resolveDir(positional), flags);
      break;
    }
    case "report": {
      const { cmdReport } = await import("./commands/report.js");
      await cmdReport(resolveDir(positional), flags);
      break;
    }
    case "verify": {
      const { cmdVerify } = await import("./commands/verify.js");
      await cmdVerify(resolveDir(positional), flags);
      break;
    }
    case "ready": {
      const { cmdReady } = await import("./commands/ready.js");
      await cmdReady(resolveDir(positional), flags);
      break;
    }
    case "recommend": {
      const { cmdRecommend } = await import("./commands/recommend.js");
      await cmdRecommend(resolveDir(positional), flags);
      break;
    }
    case "import":
    case "analyze": {
      const { cmdAnalyze } = await import("./commands/analyze.js");
      await cmdAnalyze(resolveDir(positional), flags, multiFlags);
      await postWriteHealthWarning(resolveDir(positional), flags.format === "json");
      break;
    }
    case "export": {
      const { cmdExport } = await import("./commands/export.js");
      await cmdExport(resolveDir(positional), flags);
      break;
    }
    case "codeowners": {
      const { cmdCodeOwners } = await import("./commands/codeowners.js");
      await cmdCodeOwners(resolveDir(positional), flags);
      break;
    }
    case "product": {
      const { sub, ref, dir } = subcommandArgs(positional);
      requireRexDir(dir);
      const { cmdProduct } = await import("./commands/product.js");
      await cmdProduct(dir, sub, ref, flags, multiFlags);
      break;
    }
    case "change": {
      const { sub, ref, dir } = subcommandArgs(positional);
      requireRexDir(dir);
      const { cmdChange } = await import("./commands/change.js");
      await cmdChange(dir, sub, ref, flags, multiFlags);
      break;
    }
    case "branch": {
      // `branch add|remove <id>… [dir]`, `branch show [dir]`: a trailing
      // existing directory is the project dir, everything else is an id.
      const [sub, ...rest] = positional;
      const last = rest[rest.length - 1];
      const lastIsDir = last !== undefined && existsSync(last) && statSync(last).isDirectory();
      const dir = lastIsDir ? resolve(last) : process.cwd();
      requireRexDir(dir);
      const { cmdBranch } = await import("./commands/branch.js");
      await cmdBranch(dir, sub, lastIsDir ? rest.slice(0, -1) : rest, flags);
      break;
    }
    case "tree-diff": {
      const { cmdTreeDiff } = await import("./commands/tree-diff.js");
      await cmdTreeDiff(resolveDir(positional), flags);
      break;
    }
    case "import-bundle": {
      const { cmdImportBundle } = await import("./commands/import-bundle.js");
      await cmdImportBundle(resolveDir(positional), flags);
      await postWriteHealthWarning(resolveDir(positional), flags.format === "json");
      break;
    }
    case "claim": {
      const { cmdClaim } = await import("./commands/claim.js");
      // Where the optional [dir] sits depends on the subcommand:
      // `claim list [dir]` and `claim release --all [dir]` put it second,
      // `claim release <taskId> [dir]` third. Slicing wrong would read the
      // task id as a directory.
      const dirArgs = positional[0] === "release" && flags.all !== "true"
        ? positional.slice(2)
        : positional.slice(1);
      await cmdClaim(resolveDir(dirArgs), positional, flags);
      break;
    }
    case "release": {
      const { cmdRelease } = await import("./commands/release.js");
      await cmdRelease(resolveDir(positional.slice(2)), positional, flags);
      break;
    }
    case "reorganize": {
      const { cmdReorganize } = await import("./commands/reorganize.js");
      await cmdReorganize(resolveDir(positional), flags);
      break;
    }
    case "health": {
      const { cmdHealth } = await import("./commands/health.js");
      await cmdHealth(resolveDir(positional), flags);
      break;
    }
    case "mcp": {
      const { startMcpServer } = await import("./mcp.js");
      await startMcpServer(resolveDir(positional));
      break;
    }
    case "migrate-plan": {
      const { cmdMigratePlan } = await import("./commands/migrate-plan.js");
      await cmdMigratePlan(resolveDir(positional), flags);
      break;
    }
    case "migrate-diff": {
      const { cmdMigrateDiff } = await import("./commands/migrate-diff.js");
      await cmdMigrateDiff(flags);
      break;
    }
    case "migrate-apply": {
      const { cmdMigrateApply } = await import("./commands/migrate-apply.js");
      await cmdMigrateApply(resolveDir(positional), flags);
      break;
    }
    case "migrate-to-md": {
      const { cmdMigrateToMd } = await import("./commands/migrate-to-md.js");
      await cmdMigrateToMd(resolveDir(positional), flags);
      break;
    }
    case "migrate-to-folder-tree": {
      const { cmdMigrateToFolderTree } = await import("./commands/migrate-to-folder-tree.js");
      await cmdMigrateToFolderTree(resolveDir(positional), flags);
      break;
    }
    case "migrate-folder-tree-filenames": {
      const { cmdMigrateFolderTreeFilenames } = await import("./commands/migrate-folder-tree-filenames.js");
      await cmdMigrateFolderTreeFilenames(resolveDir(positional), flags);
      break;
    }
    case "migrate-slugs": {
      const { cmdMigrateSlugs } = await import("./commands/migrate-slugs.js");
      await cmdMigrateSlugs(resolveDir(positional), flags);
      break;
    }
    case "merge-driver": {
      const { cmdMergeDriver } = await import("./commands/merge-driver.js");
      await cmdMergeDriver(positional);
      break;
    }
    case "merge-state": {
      const { cmdMergeState } = await import("./commands/merge-state.js");
      await cmdMergeState(positional);
      break;
    }
    case "parse-md": {
      const { cmdParseMd } = await import("./commands/parse-md.js");
      const stdinInput = flags.stdin === "true" ? await readStdin() : "";
      await cmdParseMd(resolveDir(positional), flags, stdinInput);
      break;
    }
    case "backfill-commit-attribution": {
      const { cmdBackfillCommitAttribution } = await import("./commands/backfill-commit-attribution.js");
      await cmdBackfillCommitAttribution(resolveDir(positional), flags);
      break;
    }
    default: {
      // Check if the user tried an ndx-only orchestration command
      const NDX_ONLY_COMMANDS: Record<string, string> = {
        plan: "ndx plan",
        work: "ndx work",
        "self-heal": "ndx self-heal",
        start: "ndx start",
        ci: "ndx ci",
        dev: "ndx dev",
        refresh: "ndx refresh",
        config: "ndx config",
      };
      if (Object.hasOwn(NDX_ONLY_COMMANDS, command)) {
        throw new CLIError(
          `"${command}" is an orchestrator command. Run: ${NDX_ONLY_COMMANDS[command]} .`,
        );
      }

      const REX_COMMANDS = [
        "init", "status", "tree", "tree-diff", "next", "add", "update", "move", "remove", "reshape",
        "prune", "restore", "validate", "fix", "usage", "report", "verify", "ready", "log",
        "recommend", "analyze", "import", "export", "import-bundle", "codeowners",
        "release", "reorganize", "health", "product", "change", "branch", "mcp",
        "migrate-plan", "migrate-diff", "migrate-apply", "migrate-to-md", "migrate-to-folder-tree", "migrate-folder-tree-filenames", "migrate-slugs", "merge-driver", "merge-state", "parse-md",
        "backfill-commit-attribution",
      ];
      const typoHint = formatTypoSuggestion(command, REX_COMMANDS, "rex ");
      throw new CLIError(
        `Unknown command: ${command}`,
        typoHint ?? "Run 'rex --help' to see available commands.",
        CLI_ERROR_CODES.UNKNOWN_COMMAND,
      );
    }
  }
}

async function main(): Promise<void> {
  const { command, positional, flags, multiFlags } = parseArgs(process.argv.slice(2));

  // Show help: per-command help when a command is given, else top-level usage.
  if (!command) {
    usage();
    process.exit(0);
  }
  if (flags.help) {
    if (!showCommandHelp(command)) {
      usage();
    }
    process.exit(0);
  }

  setQuiet(flags.quiet === "true");
  setVerbose(flags.verbose === "true");
  setDebug(flags.debug === "true");

  try {
    noteLegacyLayout(command, positional);
    await dispatchCommand(command, positional, flags, multiFlags);
    // Work a command left running after its write (a generated short title).
    await whenBackgroundWorkSettles();
  } catch (err) {
    handleCLIError(err, flags.debug === "true");
  }
}

main();
