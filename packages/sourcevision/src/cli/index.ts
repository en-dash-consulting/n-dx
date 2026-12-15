#!/usr/bin/env node

/**
 * Sourcevision CLI
 *
 * Commands:
 *   init               - Initialize .sourcevision/ in current project
 *   analyze [dir]      - Run analysis pipeline
 *   serve [dir]        - Start local viewer server
 *   validate [dir]     - Validate .sourcevision/ output files
 *   readiness [dir]    - Print the SDLC readiness scorecard
 *   needs-work [dir]   - Print which analysis items need work and the zones they mark
 *   export-pdf [dir]   - Export analysis as a PDF report
 *   iso [dir]          - Render a standalone isometric architecture map
 *   pr-markdown [dir]  - Regenerate PR markdown in .sourcevision/
 *   git-credential-helper - Interactive GitHub credential setup helper
 *   mcp [dir]          - Start MCP server for AI tool integration
 *   pack add|bundle|list|remove - Manage language packs in the per-user pack directory
 */

import { resolve } from "node:path";
import { usage, showCommandHelp } from "./help.js";
import { cmdInit } from "./commands/init.js";
import { cmdReset } from "./commands/reset.js";
import { cmdAnalyze, narrateDeps } from "./commands/analyze.js";
import { cmdNarrate } from "./commands/narrate.js";
import { cmdValidate } from "./commands/validate.js";
import { cmdReadiness } from "./commands/readiness.js";
import { cmdNeedsWork } from "./commands/needs-work.js";
import { cmdExportPdf } from "./commands/export-pdf.js";
import { cmdIso, parseIsoArgs } from "./commands/iso.js";
import { cmdGitCredentialHelper } from "./commands/git-credential-helper.js";
import { cmdPrMarkdown } from "./commands/pr-markdown.js";
import { cmdWorkspace } from "./commands/workspace.js";
import { cmdPack } from "./commands/pack.js";
import { CLIError, handleCLIError, requireSvDir } from "./errors.js";
import { setQuiet, setVerbose, setDebug } from "./output.js";
import { CLI_ERROR_CODES, disableCwdCommandSearch, formatTypoSuggestion, suppressKnownDeprecations, watchParentProcess } from "@n-dx/llm-client";
import { DEFAULT_SERVE_PORT } from "../constants.js";

suppressKnownDeprecations();
// Windows: no bare command (git, gh, cmd.exe) is looked up in a project's
// directory before PATH, in this process or any child it starts.
disableCwdCommandSearch();
// Spawned by a dashboard that is then killed outright: take our tree down with it.
watchParentProcess();

const args = process.argv.slice(2);
const command = args[0];

// ── arg parsing & dispatch ──────────────────────────────────────────────────

let port = DEFAULT_SERVE_PORT;
let quiet = false;
let verboseMode = false;
let debugMode = false;
let help = false;
let json = false;
let outputPath: string | undefined;
const passthrough: string[] = [];

for (const a of args.slice(1)) {
  if (a.startsWith("--port=")) {
    port = parseInt(a.split("=")[1], 10);
  } else if (a.startsWith("--output=") || a.startsWith("-o=")) {
    outputPath = a.split("=").slice(1).join("=");
  } else if (a === "--json") {
    json = true;
  } else if (a === "--quiet" || a === "-q") {
    quiet = true;
  } else if (a === "--verbose") {
    verboseMode = true;
  } else if (a === "--debug") {
    debugMode = true;
  } else if (a === "--help" || a === "-h") {
    help = true;
  } else if (
    a.startsWith("--phase=") || a.startsWith("--only=") || a.startsWith("--target-pass=")
    || a === "--fast" || a === "--full" || a === "--deep" || a === "--lite" || a === "--narrate" || a === "--per-zone" || a === "--wait"
    || a === "--include-minified" || a === "--include-third-party"
    || a.startsWith("--third-party=") || a.startsWith("--third-party-file=") || a.startsWith("--exclude-dir=")
  ) {
    passthrough.push(a);
  }
}

setQuiet(quiet);
setVerbose(verboseMode);
setDebug(debugMode);

// First non-flag arg after command is the target dir
const targetArg = args.slice(1).find((a) => !a.startsWith("-"));

async function cmdServe(dir: string, port: number): Promise<void> {
  const absDir = resolve(dir);
  const { startServe } = await import("./serve.js");
  await startServe(absDir, port);
}

async function cmdMcp(dir: string): Promise<void> {
  const absDir = resolve(dir);
  const { startMcpServer } = await import("./mcp.js");
  await startMcpServer(absDir);
}

// Commands that require .sourcevision/ to exist
// `iso` is absent deliberately: --source=scan derives zones from the file tree
// and must work on a project that has never been analyzed. cmdIso gates itself.
const NEEDS_SV_DIR = new Set(["serve", "validate", "reset", "pr-markdown", "mcp", "narrate", "readiness", "needs-work"]);

try {
  // Show help: per-command help when --help/-h is given with a command,
  // else top-level usage.
  if (help && command && command !== "--help" && command !== "-h") {
    if (!showCommandHelp(command)) {
      usage();
    }
    process.exit(0);
  }

  if (command && NEEDS_SV_DIR.has(command)) {
    requireSvDir(resolve(targetArg || "."));
  }

  switch (command) {
    case "init":
      cmdInit(targetArg || ".");
      break;
    case "analyze":
      await cmdAnalyze(targetArg || ".", passthrough);
      break;
    case "narrate":
      await cmdNarrate(targetArg || ".", { deps: narrateDeps() });
      break;
    case "serve":
      await cmdServe(targetArg || ".", port);
      break;
    case "validate":
      cmdValidate(targetArg || ".");
      break;
    case "readiness":
      cmdReadiness(targetArg || ".", { json });
      break;
    case "needs-work":
      cmdNeedsWork(targetArg || ".", { json });
      break;
    case "reset":
      cmdReset(targetArg || ".");
      break;
    case "export-pdf":
      await cmdExportPdf(targetArg || ".", { output: outputPath });
      break;
    case "iso":
      await cmdIso(targetArg || ".", parseIsoArgs(args.slice(1)));
      break;
    case "pr-markdown":
      await cmdPrMarkdown(targetArg || ".");
      break;
    case "git-credential-helper":
      cmdGitCredentialHelper();
      break;
    case "workspace":
      // Parses its own arguments: an --add/--remove value is never the root.
      await cmdWorkspace(args.slice(1));
      break;
    case "mcp":
      await cmdMcp(targetArg || ".");
      break;
    case "pack":
      await cmdPack(args.slice(1));
      break;
    case "--help":
    case "-h":
    case undefined:
      usage();
      break;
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
        config: "ndx config",
      };
      if (command && Object.hasOwn(NDX_ONLY_COMMANDS, command)) {
        throw new CLIError(
          `"${command}" is an orchestrator command. Run: ${NDX_ONLY_COMMANDS[command]} .`,
        );
      }

      const SV_COMMANDS = ["init", "analyze", "serve", "validate", "readiness", "needs-work", "reset", "export-pdf", "iso", "pr-markdown", "git-credential-helper", "mcp", "workspace", "pack"];
      const typoHint = formatTypoSuggestion(command, SV_COMMANDS, "sourcevision ");
      throw new CLIError(
        `Unknown command: ${command}`,
        typoHint ?? "Run 'sourcevision --help' to see available commands.",
        CLI_ERROR_CODES.UNKNOWN_COMMAND,
      );
    }
  }
} catch (err) {
  handleCLIError(err, debugMode);
}
