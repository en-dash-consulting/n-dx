#!/usr/bin/env node
/**
 * Hench CLI entry point.
 *
 * Package architecture — functional subzones:
 *
 *   cli/         CLI interface: arg parsing, command dispatch, output formatting
 *   agent/       Core agent logic: run loops, brief assembly, review & analysis
 *     lifecycle/ Agent execution loops and token tracking
 *     planning/  Task brief assembly and system prompt generation
 *     analysis/  Post-run review, summary, and stuck detection
 *   tools/       Tool integrations: shell exec, file ops, git, Rex, test runner
 *   guard/       Security: command allowlisting, path validation, shell blocking
 *   store/       Persistence: run records, config I/O
 *   schema/      Config schema and validation
 *   types/       Shared type definitions
 *   validation/  Completion validation rules
 *
 * @module hench/cli
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { usage } from "./commands/constants.js";
import { showCommandHelp } from "./help.js";
import { CLIError, handleCLIError, requireHenchDir } from "./errors.js";
import { setQuiet, setVerbose, setDebug } from "./output.js";
import { CLI_ERROR_CODES, disableCwdCommandSearch, formatTypoSuggestion, suppressKnownDeprecations, watchParentProcess } from "../prd/llm-gateway.js";
import { resolveHenchPaths } from "../store/paths.js";

suppressKnownDeprecations();
// Windows: no bare command (git, gh, cmd.exe) is looked up in a project's
// directory before PATH, in this process or any child it starts.
disableCwdCommandSearch();
// A no-op unless the dashboard spawned this run with parentWatch (the
// epic-by-epic engine): then a server killed outright, which runs no shutdown,
// still takes this run and the vendor CLI under it down.
watchParentProcess();

function parseArgs(argv: string[]): {
  command: string | undefined;
  positional: string[];
  flags: Record<string, string>;
} {
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  let command: string | undefined;

  for (const arg of argv) {
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        flags[arg.slice(2)] = "true";
      }
    } else if (arg === "-h") {
      flags.help = "true";
    } else if (arg === "-q") {
      flags.quiet = "true";
    } else if (!command) {
      command = arg;
    } else {
      positional.push(arg);
    }
  }

  return { command, positional, flags };
}

async function main(): Promise<void> {
  const { command, positional, flags } = parseArgs(process.argv.slice(2));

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

  // Resolve dir: last positional arg or cwd
  const resolveDir = (): string => {
    const last = positional[positional.length - 1];
    if (last && !last.startsWith("-")) {
      return resolve(last);
    }
    return process.cwd();
  };

  // `validate-tokens` and `cache` both dispatch below; omitting either here
  // makes the command unreachable, since an unlisted name is rejected as
  // unknown before the switch is ever reached.
  const HENCH_COMMANDS = ["init", "run", "record", "usage", "status", "show", "config", "template", "review", "cache", "trust", "validate-tokens", "check-runs", "backfill-commits", "runs", "unsaved", "save-points"];

  // Orchestration commands that belong to ndx, not hench directly
  const NDX_ONLY_COMMANDS: Record<string, string> = {
    plan: "ndx plan",
    work: "ndx work",
    "self-heal": "ndx self-heal",
    start: "ndx start",
    ci: "ndx ci",
    dev: "ndx dev",
    refresh: "ndx refresh",
    export: "ndx export",
    analyze: "ndx analyze",
  };

  try {
    // Resolve unknown and ndx-only commands before any directory checks so
    // typo hints and redirect messages are shown even without .hench/ present.
    if (!HENCH_COMMANDS.includes(command)) {
      if (Object.hasOwn(NDX_ONLY_COMMANDS, command)) {
        throw new CLIError(
          `"${command}" is an orchestrator command. Run: ${NDX_ONLY_COMMANDS[command]} .`,
        );
      }
      const typoHint = formatTypoSuggestion(command, HENCH_COMMANDS, "hench ");
      throw new CLIError(
        `Unknown command: ${command}`,
        typoHint ?? "Run 'hench --help' to see available commands.",
        CLI_ERROR_CODES.UNKNOWN_COMMAND,
      );
    }

    // `usage <sub> [dir]`: the subcommand is a positional, not a directory.
    const usageDir = (): string =>
      positional.length > 1 ? resolve(positional[positional.length - 1]) : process.cwd();

    // `review <sub> <run-id> [dir]`: two positionals precede the directory, so
    // the trailing arg is only a path once there are more than two of them.
    const reviewDir = (): string =>
      positional.length > 2 ? resolve(positional[positional.length - 1]) : process.cwd();

    // `cache <sub> [dir]`: same shape as `usage` — the subcommand is a
    // positional, so a lone arg is the subcommand and not a path.
    const cacheDir = usageDir;

    // `trust <sub> [dir]`: same shape again. It is also exempt from the
    // .hench/ check below — a checkout can carry .rex/config.json or .mcp.json
    // with no .hench/ at all, and that is exactly what it reviews.
    const trustDir = (): string => {
      const subs = new Set(["status", "accept", "revoke"]);
      const [first, second] = positional;
      const candidate = first && subs.has(first) ? second : first;
      return candidate && !candidate.startsWith("-") ? resolve(candidate) : process.cwd();
    };

    // `config accept [dir]`: the subcommand is a positional, so a lone
    // `accept` is not a path. Every other `config` form keeps resolveDir.
    const configDir = (): string =>
      positional[0] === "accept" ? usageDir() : resolveDir();

    // `unsaved <sub> [run-id] [dir]`: either may be left out, so the command says which is which.
    const unsavedDir = command === "unsaved"
      ? (await import("./commands/unsaved.js")).parseUnsavedArgs(positional).dir
      : process.cwd();

    // Ensure .hench/ exists for all known commands except init and trust, and
    // save-points, which looks for itself: its refusals are answers, in JSON when asked.
    if (command !== "init" && command !== "trust" && command !== "save-points") {
      const dirFor: Record<string, () => string> = {
        usage: usageDir,
        review: reviewDir,
        runs: reviewDir,
        unsaved: () => unsavedDir,
        cache: cacheDir,
        config: configDir,
      };
      requireHenchDir((dirFor[command] ?? resolveDir)());
    }

    switch (command) {
      case "init": {
        const { cmdInit } = await import("./commands/init.js");
        await cmdInit(resolveDir(), flags);
        break;
      }
      case "run": {
        // --resolve reports what the run would use and acts on nothing.
        if (flags.resolve !== undefined && flags.resolve !== "false") {
          const { cmdResolve } = await import("./commands/run-resolve.js");
          await cmdResolve(resolveDir(), flags);
          break;
        }
        // --plan-queue prints the advisory lane plan and runs nothing.
        if (flags["plan-queue"] !== undefined && flags["plan-queue"] !== "false") {
          const { cmdPlanQueue } = await import("./commands/plan-queue.js");
          await cmdPlanQueue(resolveDir(), flags);
          break;
        }
        const { cmdRun } = await import("./commands/run.js");
        await cmdRun(resolveDir(), flags);
        break;
      }
      case "record": {
        const { cmdRecord } = await import("./commands/record.js");
        await cmdRecord(resolveDir(), flags);
        break;
      }
      case "backfill-commits": {
        const { cmdBackfillCommits } = await import("./commands/backfill-commits.js");
        await cmdBackfillCommits(resolveDir(), flags);
        break;
      }
      case "usage": {
        const { cmdUsage } = await import("./commands/usage.js");
        await cmdUsage(usageDir(), positional, flags);
        break;
      }
      case "status": {
        const { cmdStatus } = await import("./commands/status.js");
        await cmdStatus(resolveDir(), flags);
        break;
      }
      case "show": {
        const runId = positional[0];
        if (!runId) {
          throw new CLIError(
            "Missing run ID.",
            "Usage: hench show <run-id> [dir]",
          );
        }
        const dir =
          positional.length > 1 ? resolve(positional[positional.length - 1]) : process.cwd();
        const { cmdShow } = await import("./commands/show.js");
        await cmdShow(dir, runId, flags);
        break;
      }
      case "review": {
        const { cmdReview } = await import("./commands/review.js");
        await cmdReview(reviewDir(), positional, flags);
        break;
      }
      case "runs": {
        const { cmdRuns } = await import("./commands/runs.js");
        await cmdRuns(reviewDir(), positional, flags);
        break;
      }
      case "unsaved": {
        const { cmdUnsaved } = await import("./commands/unsaved.js");
        await cmdUnsaved(positional, flags);
        break;
      }
      case "save-points": {
        const { cmdSavePoints } = await import("./commands/save-points.js");
        await cmdSavePoints(positional, flags, (dir) => existsSync(resolveHenchPaths(dir).henchDir));
        break;
      }
      case "config": {
        const { cmdConfig } = await import("./commands/config.js");
        await cmdConfig(configDir(), positional, flags);
        break;
      }
      case "template": {
        const { cmdTemplate } = await import("./commands/template.js");
        await cmdTemplate(resolveDir(), positional, flags);
        break;
      }
      case "cache": {
        const { cmdCache } = await import("./commands/cache.js");
        await cmdCache(cacheDir(), positional, flags);
        break;
      }
      case "trust": {
        const { cmdTrust } = await import("./commands/trust.js");
        await cmdTrust(trustDir(), positional, flags);
        break;
      }
      case "validate-tokens": {
        const { cmdValidateTokens } = await import("./commands/validate-tokens.js");
        const henchDir = resolveHenchPaths(resolveDir()).henchDir;
        await cmdValidateTokens(henchDir, {
          format: flags.format,
          strict: flags.strict,
          limit: flags.limit,
          "codex-only": flags["codex-only"],
        });
        break;
      }
      case "check-runs": {
        const { cmdCheckRuns } = await import("./commands/check-runs.js");
        await cmdCheckRuns(resolveDir(), flags);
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
          export: "ndx export",
          analyze: "ndx analyze",
        };
        if (Object.hasOwn(NDX_ONLY_COMMANDS, command)) {
          throw new CLIError(
            `"${command}" is an orchestrator command. Run: ${NDX_ONLY_COMMANDS[command]} .`,
          );
        }

        const HENCH_COMMANDS = ["init", "run", "record", "usage", "status", "show", "config", "template", "validate-tokens", "check-runs", "backfill-commits"];
        const typoHint = formatTypoSuggestion(command, HENCH_COMMANDS, "hench ");
        throw new CLIError(
          `Unknown command: ${command}`,
          typoHint ?? "Run 'hench --help' to see available commands.",
          CLI_ERROR_CODES.UNKNOWN_COMMAND,
        );
      }
    }
  } catch (err) {
    handleCLIError(err, flags.debug === "true");
  }
}

main();
