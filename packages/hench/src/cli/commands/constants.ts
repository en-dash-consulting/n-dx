import { formatUsage } from "../../prd/llm-gateway.js";
import { CLIError } from "../errors.js";

export const TOOL_VERSION = "0.1.0";

export function safeParseInt(value: string, name: string): number {
  const n = parseInt(value, 10);
  if (isNaN(n) || n < 1) {
    throw new CLIError(
      `Invalid --${name} value: "${value}"`,
      `Must be a positive integer.`,
    );
  }
  return n;
}

export function safeParseNonNegInt(value: string, name: string): number {
  const n = parseInt(value, 10);
  if (isNaN(n) || n < 0) {
    throw new CLIError(
      `Invalid --${name} value: "${value}"`,
      `Must be a non-negative integer (0 = unlimited).`,
    );
  }
  return n;
}

export function usage(): void {
  console.log(formatUsage({
    title: `hench v${TOOL_VERSION} — autonomous AI agent for Rex tasks`,
    usage: "hench <command> [options] [dir]",
    sections: [
      {
        title: "Commands",
        items: [
          { name: "init [dir]", description: "Create hench's state directory with config.json and runs/" },
          { name: "run [dir]", description: "Execute one task from Rex PRD" },
          { name: "record [dir]", description: "Write an assisted run record (used by the /ndx-work skill)" },
          { name: "config [key] [value]", description: "View or edit workflow configuration" },
          { name: "template [subcommand]", description: "Manage workflow templates (list, show, apply, save, delete)" },
          { name: "status [dir]", description: "Show recent run history" },
          { name: "show <run-id> [dir]", description: "Show full details of a specific run; --repoint finds where its commits went after a rebase (--write applies)" },
          { name: "review pending <run-id>", description: "List findings an autonomous review deferred for capture" },
          { name: "runs diagnose <run-id>", description: "Classify why a run did not complete and rank the next action" },
          { name: "unsaved [subcommand]", description: "The copies --keep-unsaved builds keep of unsaved files (list, put-back, done)" },
          { name: "save-points [subcommand]", description: "Copies of the folder from before a build, and of stopped steps that were set aside (save, list, set-aside, bring-back, delete)" },
          { name: "cache [subcommand]", description: "Inspect or clear the session cache (list, clear)" },
          { name: "check-runs [dir]", description: "Audit runs recorded as running in every worktree; --fix ends dead ones" },
          { name: "backfill-commits [dir]", description: "Fill commits on run records written without one, from the main branch's history" },
          { name: "validate-tokens [dir]", description: "Validate Codex token reporting accuracy" },
        ],
      },
    ],
    options: [
      { flag: "--help, -h", description: "Show this help" },
      { flag: "--quiet, -q", description: "Suppress informational output (for scripting)" },
      { flag: "--verbose", description: "Show step-level progress during long operations (agent runs)" },
      { flag: "--debug", description: "Show verbose output plus stack traces on error" },
      { flag: "--format=json", description: "Output as JSON (for status/show/config)" },
    ],
    footer: [
      "Run 'hench <command> --help' for detailed help on any command.",
    ],
  }));
}
